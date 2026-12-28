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
const BUILD = "live-83";   // shown in /live/data so the running version is visible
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
const GA_MS = 20e3, FUNNEL_MS = 60e3;   // funnels are asked only by the Worker's own run, where nobody waits (24.12.2026: one took over 20 seconds)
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
// GA4 funnels (v1alpha). A breakdown takes 15 values at most
const funnel = async (env, body) => {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1alpha/properties/${env.GA_PROPERTY_ID}:runFunnelReport`, { method: "POST", headers: { authorization: "Bearer " + await googleToken(env), "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(FUNNEL_MS) });
  if (!r.ok) throw new Error("ga4 funnel " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 120));
  return ((await r.json()).funnelTable || {}).rows || [];
};
// Return within 7, 30 and 60 days, new phones that saved a car on the day of the install beside those that checked a car and did not save that day
// (CEO save plan, 24.11; strategy: the same install cohorts for every window, only cohorts old enough for it). Both groups are fixed on the install
// day: first_save is sent on that day alone. Up to live-80 the second group was "never saved a car", and whoever saves later is someone who came back
// to do it, so all of those were taken out of it and the savers looked better than they are (measured 25.12.2026). Both groups start at their first
// car check (not at first_open: it sits in the install session, so a "new session" after it counted almost everyone). "Back" = a new session within
// the window. By whole install weeks; a week counts in a window when its last day plus the window is at most the report's end.
// Asked once a day by the Worker's own run (jobsRun), six funnels.
const RW_FROM = "2026-10-21", RW = [7, 30, 60];
const isoMon0 = d => addDays(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7));   // the Monday of a day's week
const lastSun = (end, days) => addDays(isoMon0(addDays(end, 1 - days)), -1);   // the last install week (its Sunday) whose window of so many days is over by the day end
// The people of whole install weeks. A funnel broken by week puts every step in the week it happened in and not in the week of the install (measured
// 24.12.2026: the longer the window, the more returns went missing), so a cohort is read as two plain ranges in one request: everyone who began from
// its first day, to the end of the last week's window, less those who began after its last week
const cohortR = (from, sun, days) => [{ startDate: from, endDate: addDays(sun, days) }, { startDate: addDays(sun, 1), endDate: addDays(sun, days) }];
function cohort(rows, i) {   // i: which of the request's ranges is the cohort's first
  const at = (k, step) => { const r = (rows || []).find(x => { const v = x.dimensionValues.map(y => y.value); return v[0].startsWith(step + ".") && v[v.length - 1] === "date_range_" + k; }); return r ? Number(r.metricValues[0].value) : 0; };
  return { n: Math.max(0, at(i, 1) - at(i + 1, 1)), back: Math.max(0, at(i, 2) - at(i + 1, 2)) };
}
async function retWindows(env, end) {
  const fld = (k, v) => ({ funnelFieldFilter: { fieldName: k, stringFilter: { value: v } } }), app = [fld("platform", "Android"), fld("countryId", "IL")];
  const steps = d => [{ name: "start", filterExpression: { andGroup: { expressions: [{ funnelEventFilter: { eventName: "car_lookup" } }, ...app] } } },
    { name: "back", isDirectlyFollowedBy: false, withinDurationFromPriorStep: d * 864e2 + "s", filterExpression: { funnelEventFilter: { eventName: "session_start" } } }];
  const did = (...ns) => ({ andConditionGroups: ns.map(n => ({ conditionScoping: "USER_CRITERIA_ACROSS_ALL_SESSIONS", segmentFilterExpression: { segmentEventFilter: { eventName: n } } })) });
  const saved = { name: "saved_that_day", userSegment: { userInclusionCriteria: did("first_open", "first_save") } };
  const other = { name: "not_that_day", userSegment: { userInclusionCriteria: did("first_open"), exclusion: { userExclusionDuration: "USER_EXCLUSION_PERMANENT", userExclusionCriteria: did("first_save") } } };
  const out = { end, from: RW_FROM };
  for (const d of RW) {
    const sun = lastSun(end, d), none = { n: 0, back: 0 }; if (sun < RW_FROM) { out[d] = { s: none, ns: none }; continue; }
    const ask = group => funnel(env, { dateRanges: cohortR(RW_FROM, sun, d), funnel: { isOpenFunnel: false, steps: steps(d) }, segments: [group] });
    const [s, ns] = await Promise.all([ask(saved), ask(other)]);
    out[d] = { s: cohort(s, 0), ns: cohort(ns, 0) };
  }
  return out;
}
// Where people leave (live-79; Dudu 24.12.2026 asked for the funnels): of those who began in the 28 days to the report's end, how many got to
// each step, in this order. Site: a visit (one page load, the site keeps no cookie) -> a car check -> a way back (a save, a tap to the store, a
// calendar reminder), also by source. App: a new phone in Israel -> a check within a day -> a save within a day after it. And of the installs of
// four whole weeks, how many removed the app within 7 days. Read once a day and kept in KV by its last day: 28 days later that copy is "the 28
// days before", so a day costs five funnel calls at first and three later, one at a time, all in the Worker's own run (jobsRun).
const LEAVE_KEY = "lv:leave:";
async function leaveRead(env, end) {
  const kept = async d => { try { return env.ALERTS ? await env.ALERTS.get(LEAVE_KEY + d, "json") : null; } catch { return null; } };
  const had = await kept(end); if (had && had.site && had.app) return had;
  const evs = ns => ns.length > 1 ? { orGroup: { expressions: ns.map(n => evs([n])) } } : { funnelEventFilter: { eventName: ns[0] } }, fld = (k, v) => ({ funnelFieldFilter: { fieldName: k, stringFilter: { value: v } } });
  const WEB = [fld("platform", "web")], IL = [fld("platform", "Android"), fld("countryId", "IL")];
  // steps: [name, events, days it may take after the step before]; the answer: { all | group: [people at step 1, 2, ...] }
  const fun = (on, steps) => ({ isOpenFunnel: false, steps: steps.map(([name, ns, d], i) => ({ name, ...(i ? { isDirectlyFollowedBy: false } : {}), ...(d ? { withinDurationFromPriorStep: d * 86400 + "s" } : {}), filterExpression: { andGroup: { expressions: [evs(ns), ...on] } } })) });
  const ask = async (range, on, steps, by) => {
    const rows = await funnel(env, { dateRanges: [{ startDate: range[0], endDate: range[1] }], ...(by ? { funnelBreakdown: { breakdownDimension: { name: by }, limit: 15 } } : {}), funnel: fun(on, steps) });
    const o = {};
    for (const x of rows) { const [s, g] = x.dimensionValues.map(v => v.value), i = parseInt(s, 10) - 1, k = g === undefined || g === "RESERVED_TOTAL" ? "all" : g; if (i >= 0 && i < steps.length) (o[k] ||= steps.map(() => 0))[i] = Number(x.metricValues[0].value); }
    if (!o.all || !o.all[0]) throw new Error("a funnel came back empty: " + steps[0][0]);
    return o;
  };
  const cur = [addDays(end, -27), end], was = [addDays(end, -55), addDays(end, -28)], old = await kept(was[1]);
  const site = [["visit", ["web_visit"]], ["check", ["car_lookup"]], ["way_back", ["car_save", "web_install_click", "calendar_reminder_click"]]], app = [["install", ["first_open"]], ["check", ["car_lookup"], 1], ["save", ["car_save"], 1]];
  // install weeks run Monday to Sunday; the last one counted is the last whose seven days after have passed
  const sun = lastSun(end, 7), mon = k => addDays(sun, k), four = [...cohortR(mon(-27), sun, 7), ...cohortR(mon(-55), mon(-28), 7)];
  const s = await ask(cur, WEB, site, "customEvent:src"), a = await ask(cur, IL, app);
  const gr = await funnel(env, { dateRanges: four, funnel: fun(IL, [["install", ["first_open"]], ["removed", ["app_remove"], 7]]) }), ga = cohort(gr, 0), gb = cohort(gr, 2);
  if (!ga.n) throw new Error("a funnel came back empty: install weeks");
  const s0 = old && old.site ? old.site.a : (await ask(was, WEB, site)).all, a0 = old && old.app ? old.app.a : (await ask(was, IL, app)).all;
  const by = {}; for (const [k, v] of Object.entries(s)) if (k !== "all") { const b = by[srcBucket("web", k)] ||= [0, 0, 0]; v.forEach((n, i) => { b[i] += n; }); }
  const leave = { end, w: cur, p: was, site: { a: s.all, b: s0, by }, app: { a: a.all, b: a0 }, gone: { w: [mon(-27), sun], a: [ga.n, ga.back], b: [gb.n, gb.back] }, at: new Date().toISOString() };
  if (env.ALERTS) await env.ALERTS.put(LEAVE_KEY + end, JSON.stringify(leave), { expirationTtl: 40 * 86400 }).catch(() => {});
  return leave;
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
// «ביטול» after a removal puts the car back and sends car_save from=undo: not a new save, so every count of events leaves it out (24.12.2026)
const NO_UNDO = { notExpression: { andGroup: { expressions: [{ filter: { fieldName: "eventName", stringFilter: { value: "car_save" } } }, { filter: { fieldName: "customEvent:from", stringFilter: { value: "undo" } } }] } } };
const noUndo = f => ({ andGroup: { expressions: [f, NO_UNDO] } });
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
  const [evs, life] = await Promise.all([
    safe(report(env, { dateRanges: dr, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: noUndo(REAL), limit: 400 }), "ga4 events"),
    // the app's first opens and removals in Israel by day: "installed now" is Google Play's count on its last reported day plus what came after
    safe(report(env, { dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [{ name: "date" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [APP, { filter: { fieldName: "eventName", inListFilter: { values: ["first_open", "app_remove"] } } }] } }, limit: 1000 }), "ga4 installs now")]);
  const range = r => r.dimensionValues[r.dimensionValues.length - 1].value;   // "date_range_0" (today) or "date_range_1"
  const ev = { today: {}, yesterday: {} };
  for (const r of evs || []) ev[range(r) === "date_range_0" ? "today" : "yesterday"][r.dimensionValues[0].value] = [Number(r.metricValues[0].value), Number(r.metricValues[1].value)];
  const lf = {};   // { "2026-10-19": [first opens, removals] }
  for (const r of life || []) { const v = r.dimensionValues[0].value, k = v.slice(0, 4) + "-" + v.slice(4, 6) + "-" + v.slice(6); (lf[k] ||= [0, 0])[r.dimensionValues[1].value === "app_remove" ? 1 : 0] += Number(r.metricValues[0].value); }
  daily = keep({ errors, okAt: Object.keys(errors).length ? (daily && daily.okAt) || null : new Date().toISOString(), events: evs ? ev : null, life: life ? lf : null }, daily, ["events", "life"]);
  dailyAt = Date.now(); dailyTtl = Object.keys(errors).length ? 60e3 : 300e3; return daily;
}

// Where a visit came from, in the buckets of the marketing plan. The site's events reach GA4 through the Measurement Protocol, without a
// session, so their session source is always "(not set)": the page sends the source itself with every event (src, index.html LAND): the
// utm_source of the /go/ short links, "share" for a shared report or comparison, else the referring site or app (google, search, facebook,
// whatsapp..., site = another page of luchit.app, direct). The app is one bucket, because a session inside the app carries no source worth
// reading. Site events from before src existed (20.10.2026) are "unknown".
const GO_SOURCES = ["tiktok", "instagram", "facebook", "linkedin", "youtube", "whatsapp", "newsletter", "press", "dealer", "qr", "share"];
const WEB_SOURCES = ["google", "search", "direct", "site", "embed"];   // embed: the check box that other sites put on their pages
// AI assistants add utm_source to the links in their answers (chatgpt.com reaches the page as "chatgptcom"); one bucket for all of them (CEO review
// 12.11.2026). A page that names the assistant from the referring site (REF_AI in index.html and lib/cfb.js) sends gemini and metaai too; before
// that, Gemini comes from gemini.google.com and is counted as google.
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
const reportEnd = today => addDays(today, ilHour(Date.now()) >= 12 ? -1 : -2);
let weekly = null, weeklyAt = 0, weeklyTtl = 0;
async function collectWeekly(env, today) {
  if (weekly && Date.now() - weeklyAt < weeklyTtl) return { ...weekly, cached: true };
  const errors = {}, safe = (p, k) => p.catch(e => { errors[k] = String(e.message || e).slice(0, 200); return null; });
  const end = reportEnd(today);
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
  const [evs, fails, links, hist, app, money, src, pages, saveU, bySrc, ret, appS, durs, door, e28] = await Promise.all([
    safe(report(env, { dateRanges: [dr(W), dr(P), dr(M)], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: noUndo(REAL), limit: 1000 }), "ga4 week"),
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "customEvent:kind" }, { name: "customEvent:why" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("lookup_failed")), limit: 200 }), "ga4 failures"),
    safe(report(env, { dateRanges: [dr(W), dr(P), dr(M)], dimensions: [{ name: "eventName" }, { name: "customEvent:kind" }, { name: "customEvent:via" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["link_landing", "link_open", "referral_open", "link_out", "share", "share_open"])), limit: 1000 }), "ga4 shared links"),
    safe(report(env, { dateRanges: [{ startDate: histFrom, endDate: end }], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: noUndo(withReal(any(HIST_EV))), limit: 4000 }), "ga4 history"),
    safe(report(env, { dateRanges: [dr(W), dr(P), dr(M)], dimensions: [{ name: "countryId" }], metrics: [{ name: "newUsers" }, { name: "activeUsers" }, { name: "totalUsers" }], dimensionFilter: { filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, limit: 250 }), "ga4 app"),
    safe(report(env, { dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: any(["b2b_lead_submit", "newsletter_confirm"]) }), "ga4 money"),
    safe(cfTop(env, CW[0], "refererHost", CW[1], 100), "site week sources"), safe(cfTop(env, CW[0], "requestPath", CW[1], 12, "count_DESC"), "site week pages"),
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }], metrics: [{ name: "totalUsers" }], dimensionFilter: noUndo({ andGroup: { expressions: [APP, any(["session_start", "car_lookup", "car_save"])] } }) }), "ga4 app savers"),
    // without the src field the site is one row, "unknown", rather than no table at all
    safe(srcRows(), "ga4 sources"),
    // the month's questions: each day's new installs from 1.36 on (first_open by app version), their saves on the install day and their returns
    // on days 1 to 7, both by install day (kind); and new app devices by the link that brought them to the store (google-play = found in the store)
    end >= Q_FROM ? safe(report(env, { dateRanges: [{ startDate: Q_FROM, endDate: end }], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "appVersion" }, { name: "customEvent:n" }, { name: "customEvent:kind" }], metrics: [{ name: "totalUsers" }],   // phones, not events: one sent its return twice (1.11)
      dimensionFilter: { andGroup: { expressions: [APP, any(["first_open", "first_save", "app_return"])] } }, limit: 5000 }), "ga4 return") : null,
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "firstUserSource" }, { name: "firstUserCampaignName" }, { name: "firstUserManualAdContent" }], metrics: [{ name: "newUsers" }], dimensionFilter: APP, limit: 1000 }), "ga4 app sources"),
    // how long car checks took, by the bucket the site and every app version send alike (dur: lt2, 2to5, 5to10, gt10)
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "customEvent:dur" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(only("car_lookup")), limit: 20 }), "ga4 check durations"),
    // the car-file door (1.38): the "פתיחת תיק" row seen at the end of the overview (file_cta_shown, once per car) and files opened, by where
    // (mine_set from: overview = that row, menu, home), so the 22.11 file read tells "not seen" from "not wanted"
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "eventName" }, { name: "customEvent:from" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["file_cta_shown", "mine_set"])), limit: 50 }), "ga4 file door"),
    // every event by day and by platform over the 28 days, for the drill-down of each action in the usage drawer (site or app, day by day) and the weekly funnel
    safe(report(env, { dateRanges: [dr(M)], dimensions: [{ name: "date" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: noUndo(REAL), limit: 20000 }), "ga4 events by day")]);
  // the save plan (CEO 24.11): saves and undos by door, app and site, with checks for the rate; alerts sent and opened by kind, four ISO weeks
  // (kind "test" is the reminder of the annual test)
  const [sdr, ntf] = await Promise.all([
    safe(report(env, { dateRanges: [dr(W), dr(P)], dimensions: [{ name: "platform" }, { name: "eventName" }, { name: "customEvent:from" }], metrics: [{ name: "eventCount" }], dimensionFilter: withReal(any(["car_save", "car_unsave", "car_lookup"])), limit: 1000 }), "ga4 save doors"),
    safe(report(env, { dateRanges: [{ startDate: addDays(end, -27), endDate: end }], dimensions: [{ name: "isoYearIsoWeek" }, { name: "eventName" }, { name: "customEvent:kind" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: withReal(any(["notif_sent", "notif_open"])), limit: 500 }), "ga4 alerts")]);
  const ri = r => { const v = r.dimensionValues[r.dimensionValues.length - 1].value; return /^date_range_\d$/.test(v) ? Number(v.slice(-1)) : 0; };
  const ev = [{}, {}, {}];
  for (const r of evs || []) ev[ri(r)][r.dimensionValues[0].value] = [Number(r.metricValues[0].value), Number(r.metricValues[1].value)];
  // { "shown" | "overview" | "menu" | "home" | "bought" | "other": [this week, week before] }
  const dr8 = {};
  for (const r of door || []) { const [nm, fr] = r.dimensionValues.map(x => x.value), k = nm === "file_cta_shown" ? "shown" : ["overview", "menu", "home", "bought"].includes(fr) ? fr : "other"; (dr8[k] ||= [0, 0])[ri(r)] += Number(r.metricValues[0].value); }
  const fk = [{}, {}];
  for (const r of fails || []) { const k = failKind(r.dimensionValues[0].value, r.dimensionValues[1].value), o = fk[ri(r)]; o[k] = (o[k] || 0) + Number(r.metricValues[0].value); }
  // arrivals from a shared report or comparison: web landings and app opens whose link carried s=img|full|pdf|txt|qr, or a comparison link.
  // Not arrivals from a report or a comparison: campaign links (counted apart), links that open a screen (the market, several cars, the comparison
  // tool: kinds market, bulk, compare, from 1.42), the "open in the app" bar and "copy the link" of a page already open (s=bar, s=copy: the
  // same visit going on, kept as bar) and the first launch after an install from a shared link (referral_open: the landing before it counted)
  // social: clicks on the site footer's links to our pages (link_out kind social, via = the network); other outbound links are not counted here
  const shared = [{ web: 0, app: 0, bar: 0, inst: 0, by: {} }, { web: 0, app: 0, bar: 0, inst: 0, by: {} }], social = [{}, {}], shKind = [{}, {}], shTap = [0, 0, 0];   // shKind: what was shared, { img | pdf | cmp | ...: n }; shTap: taps on share of anything but a report (they carry a kind, from 1.42), this week, the week before, 28 days
  for (const r of links || []) {
    const [name, kind, via] = r.dimensionValues.map(x => x.value), c = Number(r.metricValues[0].value), o = shared[ri(r)];
    if (name === "share_open") { if (kind && kind !== "(not set)") shTap[ri(r)] += c; continue; }
    if (!o) continue;   // the 28 days are read for the taps alone
    if (name === "link_out") { if (kind === "social" && via && via !== "(not set)") social[ri(r)][via] = (social[ri(r)][via] || 0) + c; continue; }
    if (name === "share") { shKind[ri(r)][kind || "(not set)"] = (shKind[ri(r)][kind || "(not set)"] || 0) + c; continue; }
    if (name === "referral_open") { o.inst += c; continue; }
    if (/^(campaign|market|bulk|compare)$/.test(kind)) continue;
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
  // none = the store gave no source; siteOnly = a site button on a visit without a topic; the rest of all is a tagged link without a topic or a shared report
  const aSrc = [0, 1].map(() => ({ store: 0, all: 0, site: 0, siteOnly: 0, none: 0, camp: {} }));
  for (const r of appS || []) { const o = aSrc[ri(r)], c = Number(r.metricValues[0].value), so = String(r.dimensionValues[0].value).toLowerCase(), cp = String(r.dimensionValues[1].value).toLowerCase(), ct = String(r.dimensionValues[2].value).toLowerCase();
    const own = so === "luchit.app" || so === "luchitapp", btn = own || /^[a-z][a-z0-9_]{1,30}$/.test(ct), top = tagged(so) && so !== "(direct)" && !own && tagged(cp) && cp !== "(direct)" && cp !== "(organic)" && cp !== "car_share";
    o.all += c; if (btn) o.site += c; if (so === "google-play") o.store += c; else if (top) o.camp[so + "|" + cp] = (o.camp[so + "|" + cp] || 0) + c; else if (btn) o.siteOnly += c; else if (!tagged(so) || so === "(direct)") o.none += c; }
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
  // file, recv, buy_ask, plus ("+"), compare, end (the button at the end of the page or of the buying tab, from 1.42), other (bulk, anything unknown)
  const DOOR = { file: "file", recv: "recv", buy_ask: "buy_ask", add: "plus", compare: "compare", menu: "menu", end: "end", buy_end: "end", bulk: "other", "(not set)": "other", "": "other" };
  const sd0 = () => [0, 1].map(() => ({ checks: 0, save: {}, unsave: {}, undo: 0 })), sdoor = sdr ? { app: sd0(), web: sd0() } : null;   // undo: put back within seconds of the removal
  for (const r of sdr || []) { const [pf, nm, fr] = r.dimensionValues.map(x => x.value), o = sdoor[pf === "web" ? "web" : "app"][ri(r)], c = Number(r.metricValues[0].value);
    if (nm === "car_lookup") o.checks += c; else if (nm === "car_save" && fr === "undo") o.undo += c; else { const k = DOOR[fr] || "star", t = nm === "car_save" ? o.save : o.unsave; t[k] = (t[k] || 0) + c; } }
  // { kind: { ISO week: [sent, opened, devices sent to] } }
  const alerts = ntf ? {} : null;
  for (const r of ntf || []) { const [wk, nm, kd] = r.dimensionValues.map(x => x.value), o = ((alerts[kd || "(not set)"] ||= {})[wk] ||= [0, 0, 0]);
    if (nm === "notif_sent") { o[0] += Number(r.metricValues[0].value); o[2] += Number(r.metricValues[1].value); } else o[1] += Number(r.metricValues[0].value); }
  const fresh = { errors, end, W, P, M, CW, sdoor, alerts, ev: evs ? ev : null, fails: fails ? fk : null, shared: links ? shared : null, social: links ? social : null, shareKind: links ? shKind : null, shareTap: links ? shTap : null,
    days: hist ? hd.car_lookup : null, series: hist ? hd : null,
    app: app ? appU : null, savers: saveU ? Object.fromEntries(saveU.filter(r => ri(r) === 0).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)])) : null, saversP: saveU ? Object.fromEntries(saveU.filter(r => ri(r) === 1).map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)])) : null, money: money ? { leads: Math.max(0, (m.b2b_lead_submit || 0) - testsOf("b2b_lead_submit", "2026-10-01")), subscribers: Math.max(0, (m.newsletter_confirm || 0) - testsOf("newsletter_confirm", "2026-10-01")) } : null, sources: src, pages, bySource: bySrc ? bs : null, srcSeen: bySrc ? srcSeen : null, byCamp: bySrc ? bc : null, coh: ret ? coh : null, appSrc: appS ? aSrc : null, dur: durs ? dur : null, door: door ? dr8 : null, e28: e28 ? ed : null };
  // the last good numbers stand in for a part that failed, but only for the same week (a new week starts clean)
  fresh.okAt = Object.keys(errors).some(k => k.startsWith("ga4")) ? (weekly && weekly.end === end ? weekly.okAt : null) || null : new Date().toISOString();   // the last time every Google part of the week arrived
  weekly = keep(fresh, weekly && weekly.end === end ? weekly : null, ["ev", "fails", "shared", "social", "shareKind", "shareTap", "days", "series", "app", "savers", "money", "sources", "pages", "bySource", "srcSeen", "byCamp", "coh", "appSrc", "dur", "door", "saversP", "e28", "sdoor", "alerts"]);
  // a Google part that failed is asked again after a minute; Cloudflare alone after five, so its failure does not re-run the Google queries every minute
  weeklyAt = Date.now(); weeklyTtl = Object.keys(errors).some(k => k.startsWith("ga4")) ? 60e3 : Object.keys(errors).length ? 300e3 : 900e3; return weekly;
}

// Is the app's page on Google Play open ("live")? It has been public since 18.10.2026, so a page that is not there (404, asked a second time past the
// cache) means that Google or we took the app down ("gone"). Checked hourly with a time limit; playSeen is the last answer that counted. A request
// that comes while a check is running gets the last known answer (sharing the running check could leave later requests waiting forever if the first
// one is cancelled).
let play = null, playAt = 0, playSeen = null;
async function playStatus() {
  if (Date.now() - playAt < (play ? 3600e3 : 600e3)) return play;
  playAt = Date.now();
  try {
    const page = ttl => fetch("https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&hl=he", { redirect: "manual", cf: { cacheTtl: ttl }, signal: AbortSignal.timeout(8e3) });
    let r = await page(900); if (r.status === 404) r = await page(0);
    if (r.status === 200 && (await r.text()).includes("com.ddsabag.pratirechev")) { play = "live"; playSeen = new Date().toISOString(); }
    else if (r.status === 404) { play = "gone"; playSeen = new Date().toISOString(); }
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
      const live = list.find(x => x.state === "published"), short = list.slice(0, 3); if (live && !short.includes(live)) short.push(live);   // the version on air is always told
      rel = { ok: true, at: new Date().toISOString(), list: short };
    }
  } catch (e) { rel = keepGood(rel, String(e.message || e).slice(0, 160)); }
  return rel;
}

// Exact installs from Google Play's own statistics: the monthly reports Play Console writes to its Cloud Storage bucket (stats/installs and
// stats/store_performance, by country), read with the same service account. Needs the bucket name (var PLAY_REPORTS_BUCKET, "pubsite_prod_..."
// from Download reports > Statistics) and the account-level Play Console permission "View app information and download bulk reports".
// Google posts each day a few days late, so the week here is the last 7 days that have data. Asked every 3 hours by jobsRun; it throws what went wrong.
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
async function playStats(env, today) {
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0];
  if (!bucket) throw new Error("no bucket");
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
  const day = {}, vis = new Set(), at = d => day[d] || (day[d] = [0, 0, 0, 0, 0, 0, 0]), num = v => Number(String(v || "").replace(/,/g, "")) || 0, cc = r => r.country ?? r.countryregion ?? "";
  let lastIL = "";
  const act = {}, mon = {};   // mon: device installs in every country per month, the way Play Console's "total installs" chart adds them up   // devices in Israel that have the app (active in the last 30 days), per day
  for (const r of [...(i0 || []), ...(i1 || [])]) {
    const d = isoDay(r.date || ""); if (!d) continue;
    const a = at(d), dv = num(r.dailydeviceinstalls);
    a[6] += dv; const mk = d.slice(0, 7); mon[mk] = mon[mk] || [0, "9999-12-31"]; mon[mk][0] += dv; if (dv && d < mon[mk][1]) mon[mk][1] = d;
    if (cc(r) === "IL") { a[0] += num(r.dailyuserinstalls); a[2] += num(r.dailyuseruninstalls); a[3] += num(r.installevents); act[d] = (act[d] || 0) + num(r.activedeviceinstalls); if (d > lastIL) lastIL = d; }
    else a[1] += num(r.dailyuserinstalls);
  }
  for (const r of [...(s0 || []), ...(s1 || [])]) { const d = isoDay(r.date || ""); if (d && cc(r) === "IL") { vis.add(d); const a = at(d); a[4] += num(r.storelistingvisitors); a[5] += num(r.storelistingacquisitions); } }
  const last = Object.keys(day).sort().pop();   // the newest day Google has posted
  if (!last) throw new Error("the installs report has no rows");
  const sum = w => { const o = [0, 0, 0, 0, 0, 0, 0]; for (const [d, a] of Object.entries(day)) if (d >= w[0] && d <= w[1]) a.forEach((v, i) => { o[i] += v; });
    return { users: o[0], abroad: o[1], uninstalls: o[2], events: o[3], visitors: o[4], acquisitions: o[5], dev: o[6], vdays: [...vis].filter(d => d >= w[0] && d <= w[1]).length }; };   // vdays: days of the week that have a store-visitors row for Israel
  // the running total since the first install: the Worker reads only this month and last, so each month's sum is kept in KV (private) and added up
  let cum = null, cumFrom = null;
  try { if (env.ALERTS) { const K = "lv:play:months", old = (await env.ALERTS.get(K, "json")) || {}, all = { ...old };
    for (const [k, v] of Object.entries(mon)) all[k] = v;
    if (JSON.stringify(all) !== JSON.stringify(old)) await env.ALERTS.put(K, JSON.stringify(all));
    const ks = Object.keys(all).sort(); cum = ks.reduce((t, k) => t + (all[k][0] || 0), 0); cumFrom = ks.map(k => all[k]).find(v => v[0])?.[1] || null; } } catch {}
  const W = [addDays(last, -6), last], P = [addDays(last, -13), addDays(last, -7)];
  const wk = {}; for (let s = gSun(addDays(last, -42)); addDays(s, 6) <= last; s = addDays(s, 7)) { const o = sum([s, addDays(s, 6)]); wk[s] = [o.users, o.uninstalls]; }   // whole weeks, for the live goals
  return { ok: true, at: new Date().toISOString(), last, W, P, cur: sum(W), prev: sum(P), wk, cum, cumFrom, store: !!(s0 || s1), active: lastIL ? act[lastIL] : null, activeDay: lastIL || null };
}

// The store rating for milestone M3 (rating 4.5 or more, 21 ratings): Play Console's monthly reports in the same bucket. The average is the
// lifetime "Total Average Rating" of the newest day in stats/ratings; the count is every rating in reviews/ (a star rating with or without
// text, one row per person, from the first month on Play, 10.2026). A closed month's count is kept in KV (lv:rv:<yyyymm>) so a run
// reads two months, not every month since launch. Asked every 6 hours by jobsRun; it throws what went wrong.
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
async function playRatings(env, today) {
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0];
  if (!bucket) throw new Error("no bucket");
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
  return { ok: true, at: new Date().toISOString(), avg: avg ?? (n ? Math.round(sum / n * 100) / 100 : null), avgDay: avgDay || null, own: avg == null,
    n, txt: all.reduce((t, o) => t + o.txt, 0), last: all.reduce((t, o) => (o.last > t ? o.last : t), "") || null };
}

// GA4 counts days in the property's time zone; the screen assumes Israel, so it says when that is not so (Admin API, read-only, once a day by jobsRun)
async function gaTimeZone(env) {
  const r = await fetch(`https://analyticsadmin.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}`, { headers: { authorization: "Bearer " + await googleToken(env) }, signal: AbortSignal.timeout(SIDE_MS) });
  if (!r.ok) throw new Error("analytics admin " + r.status);
  return { ok: true, at: new Date().toISOString(), tz: (await r.json()).timeZone || "" };
}

const SC = "sc-domain:luchit.app";
// was: the copy kept from the run before; a part that fails now keeps its numbers from there, as long as they are of the same week
async function collectSeo(env, today, was) {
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
  const old = was && was.range && was.range[1] === w1[1] ? was : null; fresh.okAt = Object.keys(errors).length ? (old && old.okAt) || null : new Date().toISOString();
  if (cur && !fresh.cur) fresh.cur = { clicks: 0, imps: 0, ctr: 0, pos: null };
  if (prev && !fresh.prev) fresh.prev = { clicks: 0, imps: 0, ctr: 0, pos: null };
  return keep(fresh, old, ["cur", "prev", "days", "queries", "pages", "sitemaps"]);
}

// ---- what changes a few times a day (live-79) ----
// A Worker request may make only 50 outside calls, and a cold opening of the page had grown to 69: the last ones, Google Play's files and the small
// files from GitHub, could be refused without a word. So the leave funnels, the return windows, Search Console, Play's reports and the property's time
// zone are asked by the Worker's own run every ten minutes, each when its time comes and at most three in one run, and are kept in KV as one document.
// The page only reads it. A try that fails keeps the last good answer, which carries its own dates, and is repeated after half an hour.
const JOBS_KEY = "lv:jobs", JOBS_EACH = 3, JOB_RETRY = 1800e3;
// every: asked again after this long (or due says when); late: from this age on the page is told, under the name err
const newEnd = (v, end) => v.end !== end;
const JOBS = {
  leave: { due: newEnd, late: 3 * 864e5, err: "where people leave", ask: (env, today, end) => leaveRead(env, end) },
  retWin: { due: newEnd, late: 3 * 864e5, err: "ga4 return windows", ask: (env, today, end) => retWindows(env, end) },
  seo: { every: 3600e3, late: 6 * 3600e3, err: "seo", ask: (env, today, end, was) => collectSeo(env, today, was) },
  stats: { every: 3 * 3600e3, ask: (env, today) => playStats(env, today) },
  rating: { every: 6 * 3600e3, ask: (env, today) => playRatings(env, today) },
  gaTz: { every: 864e5, ask: env => gaTimeZone(env) }
};
async function jobsRun(env) {
  if (!env.ALERTS) return;
  const now = Date.now(), today = ilDay(now), end = reportEnd(today); let doc, n = 0;
  try { doc = (await env.ALERTS.get(JOBS_KEY, "json")) || {}; } catch { return; }   // not read: writing now would erase what it holds
  for (const [k, J] of Object.entries(JOBS)) {
    const o = doc[k] || { at: 0, tried: 0, err: null, v: null };
    if (n >= JOBS_EACH || (o.err && now - o.tried < JOB_RETRY) || (o.v && !(J.due ? J.due(o.v, end) : now - o.at >= J.every))) continue;
    n++; o.tried = now; doc[k] = o;
    try { const v = await J.ask(env, today, end, o.v), part = Object.values(v.errors || {}); if (!part.length || !o.v || Object.keys(o.v.errors || {}).length || now - o.at > J.late) o.v = v; o.err = part.length ? String(part[0]) : null; if (!part.length) o.at = now; }
    catch (e) { o.err = String((e && e.message) || e).replace(/\s+/g, " ").slice(0, 160); }
  }
  if (n) await env.ALERTS.put(JOBS_KEY, JSON.stringify(doc));
}
let jobs = null, jobsAt = 0;
async function jobsRead(env) {   // null: KV did not answer and this isolate has no copy
  if (jobs && Date.now() - jobsAt < 120e3) return jobs;
  try { const d = env.ALERTS ? await env.ALERTS.get(JOBS_KEY, "json") : null; if (d) { jobs = d; jobsAt = Date.now(); } } catch {}
  return jobs;
}
// one job's answer as the page reads it: the last good one, marked stale when the newest try failed; a source that never answered says why
const jobView = (J, k) => { const o = J && J[k]; return !o ? null : o.v ? (o.err && o.v.ok ? { ...o.v, stale: o.err } : o.v) : JOBS[k].err ? null : { ok: false, why: o.err || "" }; };
const jobErrors = J => { const e = {}; if (J) for (const [k, D] of Object.entries(JOBS)) { const o = J[k]; if (D.err && o && Date.now() - o.at > D.late) Object.assign(e, k === "seo" && o.v && Object.keys(o.v.errors || {}).length ? o.v.errors : { [D.err]: o.err || "not asked since " + new Date(o.at).toISOString().slice(0, 16) }); } return e; };

// agent news for the flashes card: what .github/scripts/flash.mjs writes (branch "flashes", public-safe text), and every alert the router
// recorded as sent to Telegram (branch "alert-state": the key's fixed Hebrew headline he and section sc, never the message text). Most
// alerts go only through the router, so without it the card stopped at 16.10. A router alert of the same kind and the same weight (news, or
// a failure / a decision) within 10 minutes of a flash.mjs item is the same news: it is left out, and the item takes its state (q). l: alert = a failure, wait = asks for the
// owner's decision, info = news only. How a problem ended is news, never an alert: "fixed" (closed by a check that passed, and told) is
// "✅ טופל", a self-repair (a failure's "quiet" entry that closed its own item, outcome self) is "✅ תוקן לבד"; news that was over when it was
// told (a post that went up, a version that reached production) has the same outcome and is plain news. q 1: a failure that needs no one's
// attention now (told quietly, or waiting for the morning message; 2: closed since), so the attention list does not count it. One the morning
// message rang for (item field rang: a failure still open after more than a day, alert.mjs overdue) is not q any more.
const RKIND = k => { const f = String(k).split(":")[0];
  return /^(review|review3|vitals|reviews)$/.test(f) ? "reviews" : /^(ship|listing|watch|safety|prod|notes|copy|relguard)$/.test(f) ? "release"
    : /^(guard|ministry|checker|truth|catalog|stl|recalls|km|zonea)$/.test(f) ? "data" : /^(seo|seo-auto|mention|mag|nl|comp|social|kitqa)$/.test(f) ? "content"
    : f === "exp" ? "experiment" : f === "ceo" ? "ceo" : "infra"; };
// shadow entries (sh 1): the caller sent as td says; routed ones: the router sent it (loud, at night, a reminder, quietly, or how it ended),
// or handed it back to the caller's own send
const RSENT = e => e.sh === 1 ? e.td !== "none" : ["loud", "night", "remind", "remind-night", "quiet", "fixed"].includes(e.a) || (["legacy", "failed"].includes(e.a) && e.td !== "none");
// openFails: the faults whose item is still open now, by the last word told on each: { t, x, k, q: 1 when it was told quietly and has not rung
// since (someone is on it), c: 1 critical }
let flashes = null, flashesAt = 0, flRaw = null, stRaw = null, openFails = null;
async function getFlashes() {
  if (flashes && Date.now() - flashesAt < 300e3) return flashes;
  const get = async path => { try { const r = await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/" + path, { cf: { cacheTtl: 120 }, signal: AbortSignal.timeout(8e3) }); return r.ok ? await r.json() : null; } catch { return null; } };
  const [fl, st] = await Promise.all([get("flashes/flashes.json"), get("alert-state/state.json")]);   // a failed read keeps the last good one
  if (Array.isArray(fl)) flRaw = fl;
  if (st && Array.isArray(st.log)) stRaw = st;
  if (!flRaw && !stRaw) return null;   // neither list ever loaded: that is not "nothing happened"
  const own = (flRaw || []).filter(f => f && f.t && f.x).map(f => ({ ...f })), at = f => Date.parse(f.t);
  const twin = r => own.filter(f => f.k === r.k && (f.l === "info") === (r.l === "info") && Math.abs(at(f) - at(r)) < 600e3).sort((a, b) => Math.abs(at(a) - at(r)) - Math.abs(at(b) - at(r)))[0];
  const routed = stRaw ? stRaw.log.filter(e => e && e.he && e.t && RSENT(e)).map(e => {
    const it = (stRaw.items || {})[e.k] || {}, u = it.u, link = Array.isArray(u) && typeof u[0] === "string" && u[0].startsWith("https://") ? u[0] : "";
    const done = e.a === "fixed" ? "✅ טופל: " : e.a === "quiet" && e.sc === "fail" && it.out === "self" && it.outAt === e.t ? "✅ תוקן לבד: " : "";
    const l = done ? "info" : e.sc === "fail" ? "alert" : e.sc === "wait" ? "wait" : "info";
    const q = l === "info" ? 0 : it.open === false && Date.parse(it.outAt) >= Date.parse(e.t) ? 2 : l === "alert" && e.a === "quiet" && !(it.open && it.rang) ? 1 : 0;
    return { t: e.t, k: RKIND(e.k), l, x: done + e.he, ...(q ? { q } : {}), ...(link ? { u: link } : {}) };
  }).filter(r => { const f = twin(r); if (f && r.q) f.q = r.q; return !f; }) : [];
  if (stRaw) {
    const newest = {}; for (const e of stRaw.log) if (e && e.he && e.t && RSENT(e) && !(newest[e.k] && newest[e.k].t > e.t)) newest[e.k] = e;
    openFails = Object.entries(stRaw.items || {}).filter(([k, it]) => it && it.open === true && newest[k] && newest[k].sc === "fail" && newest[k].a !== "fixed")
      .map(([k, it]) => ({ t: newest[k].t, x: newest[k].he, k: RKIND(k), ...(newest[k].a === "quiet" && !it.rang ? { q: 1 } : {}), ...(it.lv === "critical" ? { c: 1 } : {}) })).sort((a, b) => at(b) - at(a)).slice(0, 10);
  }
  flashes = [...own, ...routed].sort((a, b) => at(b) - at(a)).slice(0, 30);
  flashesAt = Array.isArray(fl) && st ? Date.now() : Date.now() - 240e3; return flashes;   // half a list is asked again in a minute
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
// same block for its selftest and backtest. Our own counts are never written in this public file: they reach only the page, KV and the private KPI
// file. What stands below is the plan's lines.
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
// disp: how many times more than pure chance the metric's daily counts scatter (variance over mean, weekday and week level taken out; measured 24.12.2026)
// road: the growth goal is the line from the month's level to that gate line (G_GATEL). watch: counted and kept, never judged against a goal
// lens 1: one of the 8 judged on the CEO lens. lag 1: judged a week late, once the data is whole (day 1 and day 7 returns, Search Console)
const G_REC = [
  { k: "checks", t: "growth", road: "checks", lens: 1, disp: 5.8, plan: "weekly_checks", u: "n", owner: "שיווק", name: "בדיקות רכב בשבוע", src: "5% עד 7% בשבוע הוא קצב טוב לחברה צעירה, 10% יוצא דופן (Paul Graham, Startup = Growth)" },
  { k: "installs", t: "growth", watch: 1, lens: 1, disp: 1.9, plan: "installs_week", u: "n", owner: "שיווק", name: "התקנות בשבוע (ישראל)", src: "בלי יעד: ההתקנות אינן תנאי ב-31.3, ושבוע של כמה עשרות התקנות זז גם בלי סיבה. נבחן מול הטווח הרגיל שלו" },
  { k: "d1", t: "ratio", watch: 1, lens: 1, lag: 1, bench: 22.5, u: "pct", owner: "מוצר", name: "חזרה למחרת, משתמשים חדשים", src: "בלי יעד שבועי: מכמה עשרות התקנות בשבוע טווח הטעות רחב מכל יעד סביר, והמספר זז רק כשהאפליקציה משתנה. נשפט בכל גרסה חדשה. לשם השוואה, באנדרואיד: 20% עד 25% (AppsFlyer 2025, Adjust, Phiture)" },
  { k: "save1", t: "ratio", watch: 1, lens: 1, plus: 1, u: "pct", owner: "מוצר", name: "שמירת רכב ביום ההתקנה", src: "בלי יעד שבועי: אין רף מקובל, והמספר זז רק כשהאפליקציה משתנה. נשפט בכל גרסה חדשה" },
  { k: "ret7x", t: "line", lens: 1, lag: 1, line: 3, u: "x", owner: "אסטרטגיה", name: "חזרה תוך 7 ימים: שומרים מול לא שומרים", src: "קו החלטה, לא יעד: מתחת לקו ההחלטות שכבר התקבלו נשארות. פי 3 לאפליקציית אייפון; לתיק הרכב הקו הוא פי 1.5" },
  { k: "share", t: "ratio", watch: 1, lens: 1, disp: 1.4, bench: 3, cnt: 1, u: "per100", owner: "מוצר", name: "שיתופים ל-100 בדיקות", src: "בלי יעד: בשבוע יש שיתופים בודדים, ולכן המספר קופץ מעצמו. מוצג כשאלה פתוחה", dep: "תלוי בשינוי במוצר: בלי שינוי בדרך לשתף, המספר לא צפוי לזוז" },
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
// the week the gate reads: the last whole one, Sunday to Saturday, before its day. The road ends there (strategy, 24.12.2026). Until live-78 it
// ended in the week the gate falls in, which is not over when the decision is made
const G_GWK = gSun(gAdd(G_GATE, -7));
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
function gPois(x, f = 1) {
  const lo = x <= 0 ? 0 : x * Math.pow(1 - 1 / (9 * x) - GZ / (3 * Math.sqrt(x)), 3), y = x + 1, hi = y * Math.pow(1 - 1 / (9 * y) + GZ / (3 * Math.sqrt(y)), 3), k = Math.sqrt(Math.max(1, f));
  return [Math.max(0, x - (x - lo) * k), x + (hi - x) * k];   // f: the metric's own scatter widens the range chance alone would give
}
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
// the road to the gate is over for week w: after the week the decision reads there is no line, until the decision sets what comes next (24.12.2026)
const gOver = (g, r, w) => !!(r.road && g && g.rate && w > (g.until || G_MAR));
// a growth goal's target for week w (its Sunday): the anchor times the weekly growth for every week since the anchor's week
function gTarget(g, r, w) {
  if (!g || g.a == null || !g.aw || w <= g.aw || gOver(g, r, w)) return null;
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
    if (r.watch || gOver(g, r, w)) { [lo, hi] = gPois(v, r.disp); s = "ref"; }
    else if (tgt != null) { [lo, hi] = gPois(v, r.disp); s = v >= tgt ? "ok" : v >= .9 * tgt || hi >= tgt ? "warn" : "bad"; } else s = "cal";
  } else if (r.t === "ratio" || r.t === "line") {
    let o = row[r.k];
    const size = r.t === "line" ? (o.ns || 0) + (o.nn || 0) : o.n || 0;
    if (size < 100) { o = gPool(st, r, w, 4).o; pooled = 1; v = gVal(r, o); }
    tgt = r.t === "line" ? r.line : !r.watch && g.T != null && g.ps && w >= g.ps ? g.T : null;
    const big = r.t === "line" ? (o.ns || 0) >= 10 && (o.nn || 0) >= 10 && o.xs > 0 && o.xn > 0 : (o.n || 0) >= 30;
    if (v == null || !big) s = "early";
    else {
      if (r.t === "line") { const se = Math.sqrt(1 / o.xs - 1 / o.ns + 1 / o.xn - 1 / o.nn); lo = v * Math.exp(-GZ * se); hi = v * Math.exp(GZ * se); }
      else if (r.cnt) { const [a, b] = gPois(o.x, r.disp); lo = 100 * a / o.n; hi = 100 * b / o.n; }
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
const G_ROAD0 = "2026-12-06";   // the first week with a road line: weeks before it were judged by another goal
function gLearn(st, r, J) {
  const g = st.g[r.k]; if (!g || !g.j || r.watch) return;
  if (gOver(g, r, gWeekOf(r, J))) { delete g.red; return; }
  const last = Object.keys(g.j).sort().filter(w => !r.road || w >= G_ROAD0).slice(-4).map(w => g.j[w][2]), ok = last.filter(s => s === "ok").length, bad = last.filter(s => s === "bad").length;
  if (r.t === "growth" && !r.road && last.length === 4 && ok >= 3 && g.b !== "opt" && !g.nb && !(g.rate && J <= (g.until || G_MAR))) { g.nb = G_BAND[G_BAND.indexOf(g.b) + 1]; gLog(st, J, r.k, "band", "3 מתוך 4 השבועות האחרונים בירוק: מהחודש הבא השיפוע עולה לתרחיש " + G_BANDN[g.nb] + " של התוכנית"); }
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
    // the road: from the level of the last weeks to the gate's go-on line, by the week the gate reads. No floor, no cap and no proposal: the
    // gate does not move, so what moves is the weekly growth the line asks for, and that number is the one to read
    const go = r.road && G_GATEL[r.road] ? G_GATEL[r.road].go : null, left = go ? Math.round(gDays(w, G_GWK) / 7) : 0;
    if (go && left >= 1 && med > 0) {
      const over = med >= go, rate = over ? 1 : Math.pow(go / med, 1 / left);
      for (const p of st.props) if (p.k === r.k && p.st === "open") { p.st = "re"; p.ans = J; }
      delete g.nb; g.b ||= "base";
      Object.assign(g, { a: over ? go : med, aw: w, aws: H.map(([x, o]) => [x, gR(gVal(r, o), 1)]), med: gR(med, 1), ps: J, rate, until: G_GWK, flat: null,
        why: over ? "הרמה שלנו כבר מעל קו ההמשך: הקו הוא קו ההמשך עצמו" : "הקו ל-31.3: מחציון " + H.length + " השבועות האחרונים עד קו ההמשך של ההכרעה" });
      gLog(st, J, r.k, first ? "set" : "month", over ? "הקו ל-31.3: הרמה שלנו מעל קו ההמשך" : "הקו ל-31.3 צויר מחדש מחציון " + H.length + " השבועות האחרונים: נדרשים " + gR((rate - 1) * 100, 1) + "% בשבוע");
      return;
    }
    if (go && left < 1) return;   // the week the decision reads is over: no new line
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
// the weekly growth the road asks for from the level of the last 4 judged weeks (their median), and the weeks left to the week the gate reads
function gNeed(st, r, cw) {
  const go = r.road && G_GATEL[r.road] ? G_GATEL[r.road].go : null, g = st.g[r.k]; if (!go || !g || !g.j) return null;
  const ws = Object.keys(g.j).sort().slice(-4), med = gMed(ws.map(w => g.j[w][0])), left = Math.round(gDays(ws[ws.length - 1], G_GWK) / 7);
  if (cw > G_GWK) return { go, over: 1 };
  if (!ws.length || !(med > 0) || left < 1) return null;
  const end = g.a != null ? gTarget(g, r, G_GWK) : null;   // where the line now in force gets by that week (a line drawn before 24.12.2026 aimed a week later, so it ends a little under the gate line until it is redrawn)
  return { go, need: med >= go ? 0 : gR((Math.pow(go / med, 1 / left) - 1) * 100, 1), weeks: left, line: g.rate && cw <= (g.until || G_MAR) ? gR((g.rate - 1) * 100, 1) : null, end: end != null ? Math.round(end) : null };
}
// a forecast to the 31.3 gate: at the pace of the last 4 weeks (a straight line on the log scale), where the weekly count gets by then
function gForecast(st, r, J) {
  const H = gHist(st, r, gWeekOf(r, J)).slice(-4); if (H.length < 4) return null;   // the pace of 4 whole weeks, or none yet
  const ys = H.map(([, o]) => Math.log(Math.max(1, gVal(r, o)))), xs = H.map((_, i) => i), mx = xs.reduce((a, b) => a + b, 0) / xs.length, my = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sl = xs.reduce((a, x, i) => a + (x - mx) * (ys[i] - my), 0) / xs.reduce((a, x) => a + (x - mx) ** 2, 0), last = H[H.length - 1][0], k = Math.max(0, Math.floor(gDays(last, G_GWK) / 7));
  // the 90% range of the pace: Student's t with 2 degrees of freedom on the residuals, never narrower than the scatter of the counts themselves
  const sxx = xs.reduce((a, x) => a + (x - mx) ** 2, 0), sse = xs.reduce((a, x, i) => a + (ys[i] - my - sl * (x - mx)) ** 2, 0), se = 2.92 * Math.sqrt(Math.max(sse / 2, (r.disp || 1) / Math.exp(my)) / sxx), d = xs.length - 1 - mx + k;
  return { pace: gR((Math.exp(sl) - 1) * 100, 1), x: Math.round(Math.exp(my + sl * d)), from: last, weeks: k,
    lo: gR((Math.exp(sl - se) - 1) * 100, 0), hi: gR((Math.exp(sl + se) - 1) * 100, 0), xl: Math.round(Math.exp(my + (sl - se) * d)), xh: Math.round(Math.exp(my + (sl + se) * d)) };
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
  const cw = gSun(today), out = { mode: st.mode, last: st.last, start: G_START, oldUntil: G_OLD_UNTIL, gate: G_GATE, gw: G_GWK, gl: G_GATEL, fc: st.last ? { checks: gForecast(st, G_BY.checks, st.last), installs: gForecast(st, G_BY.installs, st.last) } : {}, props: st.props.filter(p => p.st === "open").map(p => ({ ...p, name: G_BY[p.k].name, u: G_BY[p.k].u })), log: st.log.slice(0, 40), items: [] };
  for (const r of G_REC) {
    const g = st.g[r.k] || {}, js = Object.keys(g.j || {}).sort(), lw = js[js.length - 1] || null, lj = lw ? g.j[lw] : null;
    const now = r.watch ? null : r.t === "growth" ? gR(gTarget(g, r, cw), 1) : r.t === "ratio" ? gR(g.ps ? g.T : null, 2) : r.t === "line" ? r.line : r.t === "health" ? (g.warn ?? r.warn) : null;
    out.items.push({ k: r.k, t: r.t, watch: r.watch ? 1 : 0, road: gNeed(st, r, cw), lens: r.lens || 0, lag: r.lag || 0, u: r.u, name: r.name, owner: r.owner, src: r.src, bad: r.bad ?? null, lower: r.lower ?? null,
      disp: r.disp || 1, wk: lw, v: lj ? lj[0] : null, tgt: lj && !r.watch ? lj[1] : null, s: lj ? (r.watch && lj[2] !== "early" ? "ref" : lj[2]) : r.t === "track" ? "ref" : "early", lo: lj ? lj[3] : null, hi: lj ? lj[4] : null, pooled: lj ? lj[5] : 0,
      now, cw, a: g.a != null ? gR(g.a, 1) : null, aw: g.aw || null, aws: g.aws || null, med: g.med ?? null, b: g.b || null, nb: g.nb || null, rate: r.plan && g.b && !gOver(g, r, cw) ? gR((gSlope(g, r, gAdd(cw, 6)) - 1) * 100, 1) : null, fix: g.rate && cw <= (g.until || G_MAR) ? 1 : 0,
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
// throws when KV does not answer, so that a failed read is never taken for "no goals yet" (the weekly run would build them anew and lose the log)
const goalsRead = async env => (env.ALERTS && await env.ALERTS.get(GOALS_KEY, "json")) || null;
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
    safe(report(env, { dateRanges: [dr], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "appVersion" }, { name: "customEvent:n" }, { name: "customEvent:kind" }], metrics: [{ name: "totalUsers" }],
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
    const [tot, cr] = await Promise.all([safe(report(env, { dateRanges: drs, metrics: [{ name: "totalUsers" }], dimensionFilter: { andGroup: { expressions: [APP, ev(["session_start"])] } } }), "app devices"),   // phones where the app was opened: an update or a removal alone is an event too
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
  const [J, m] = await Promise.all([jobsRead(env), getMetrics().catch(() => null)]), rat = jobView(J, "rating"), pls = jobView(J, "stats");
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
  if (goalsBusy) return goalsRead(env);   // the weekly run is busy in this isolate: the page shows the last saved state, not none
  const now = Date.now(), today = ilDay(now), J = gSun(today), hour = ilHour(now);
  const [prev, acts, err] = await Promise.all([goalsRead(env), actsRead(env), env.ALERTS.get(GOALS_ERR, "json").catch(() => null)]);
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
const calDone = async env => (env.ALERTS && await env.ALERTS.get(CAL_KEY, "json")) || {};   // throws when KV does not answer (see goalsRead)
async function calMark(req, env) {
  let b = null; try { b = await req.json(); } catch {}
  const id = calId(b && b.id); if (!id || !env.ALERTS) return json({ ok: false }, 400);
  let m; try { m = await calDone(env); } catch { return json({ ok: false }, 503); }   // writing now would erase every other mark
  if (b.done) m[id] = new Date().toISOString(); else delete m[id];
  const keys = Object.keys(m).sort((x, y) => m[y].localeCompare(m[x])).slice(0, 300), out = Object.fromEntries(keys.map(k => [k, m[k]]));
  await env.ALERTS.put(CAL_KEY, JSON.stringify(out));
  return json({ ok: true, done: out });
}
// decisions Dudu answers on the page (POST /live/act, behind the same Access check): Workers KV luchit-alerts, key lv:act = { id: { c: the option pressed, at } }.
// Live watch copies it to the public board (metrics.json "acts") and the done-marks task relays each answer to the thread that owns the item
const ACT_KEY = "lv:act";
const actsRead = async env => (env.ALERTS && await env.ALERTS.get(ACT_KEY, "json")) || {};   // throws when KV does not answer (see goalsRead)
async function actMark(req, env) {
  let b = null; try { b = await req.json(); } catch {}
  const id = calId(b && b.id); if (!id || !env.ALERTS) return json({ ok: false }, 400);
  let m; try { m = await actsRead(env); } catch { return json({ ok: false }, 503); }   // writing now would erase every other answer
  if (b.undo) delete m[id]; else { const c = cut(b.c, 40).trim(); if (!c) return json({ ok: false }, 400); m[id] = { c, at: new Date().toISOString() }; }
  const keys = Object.keys(m).sort((x, y) => String(m[y].at).localeCompare(String(m[x].at))).slice(0, 300), out = Object.fromEntries(keys.map(k => [k, m[k]]));
  await env.ALERTS.put(ACT_KEY, JSON.stringify(out));
  return json({ ok: true, acts: out });
}
const optsOf = a => Array.isArray(a) ? a.slice(0, 4).map(x => cut(x, 40)).filter(Boolean) : undefined;   // a decision item's own answers, when the calendar gives them
const isoAt = v => typeof v === "string" && /^\d{4}-\d\d-\d\d(T[\d:.]+Z)?$/.test(v) && isFinite(Date.parse(v)) ? v : null;
// the threads write the calendar's words, sometimes about Dudu; the screen's only reader is Dudu, so it says "you"
const YOU = { "לחץ": "לחצת", "בחר": "בחרת", "כתב": "כתבת", "ענה": "ענית", "אישר": "אישרת", "ביקש": "ביקשת", "סימן": "סימנת", "החליט": "החלטת", "הדביק": "הדבקת" };
const toYou = s => String(s || "").replace(/(ש?)דודו (לחץ|בחר|כתב|ענה|אישר|ביקש|סימן|החליט|הדביק)(?![א-ת])/g, (m, a, v) => a + YOU[v]).replace(/אחרי שדודו מאשר(?![א-ת])/g, "אחרי שאישרת")
  .replace(/דודו מדביק(?![א-ת])/g, "צריך להדביק").replace(/של דודו(?![א-ת])/g, "שלך");
const cutY = (s, k) => cut(toYou(s), k);
const slimCal = c => c && typeof c === "object" ? { at: c.at, sync: typeof c.sync === "string" && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(c.sync) ? c.sync : null,
  open: (Array.isArray(c.open) ? c.open : []).slice(0, 20).map(o => ({ id: calId(o.id), what: cutY(o.what, 200), owner: cut(o.owner, 40), me: o.me ? 1 : 0, ask: cutY(o.ask, 200), opts: optsOf(o.opts), since: isoAt(o.since) })),
  // what was closed lately, of the things that waited for Dudu: the tasks screen shows it so that an answer he gave in a thread is seen as recorded
  arch: (Array.isArray(c.archive) ? c.archive : []).filter(o => o && (o.me || /^wait-/.test(o.id || "")) && isoAt(o.at)).slice(-6).reverse().map(o => ({ what: cutY(o.what, 200), owner: cut(o.owner, 40), why: cutY(o.why, 200), at: isoAt(o.at) })),
  items: (Array.isArray(c.items) ? c.items : []).filter(o => /^\d{4}-\d\d-\d\d$/.test(o.d || "")).slice(0, 80).map(o => ({ id: calId(o.id), d: o.d, t: /^\d\d:\d\d$/.test(o.t || "") ? o.t : "", what: cutY(o.what, 200), owner: cut(o.owner, 40), me: o.me ? 1 : 0, ask: cutY(o.ask, 200), opts: optsOf(o.opts) })),
  weekly: (Array.isArray(c.weekly) ? c.weekly : []).slice(0, 24).map(o => ({ when: cut(o.when, 60), what: cutY(o.what, 200), owner: cut(o.owner, 40) })),
  // the publishing board, rebuilt by the calendar bot from the autopost queue, the magazine's crons and the Cowork rules (Dudu 5.11.2026)
  pubs: (Array.isArray(c.pubs) ? c.pubs : []).filter(o => /^\d{4}-\d\d-\d\d$/.test(o.d || "") && /^\d\d:\d\d$/.test(o.t || "")).slice(0, 80).map(o => ({ d: o.d, t: o.t,
    ch: (Array.isArray(o.ch) ? o.ch : []).filter(x => /^[a-z_]{2,20}$/.test(x)).slice(0, 4), what: cutY(o.what, 120), src: /^(auto|mag|cowork)$/.test(o.src) ? o.src : "",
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
// live-75: web_visit and share join the tally, so "today" on every station comes from one source (Dudu 1.12). live-79: failed checks and crashes
// too. A minute kept by an older version holds fewer numbers; the missing ones read as 0.
const RT_KEYS = ["first_open", "car_lookup", "web_visit", "share", "lookup_failed", "app_exception"], RT_KV_EVERY = 300e3, rt0 = () => RT_KEYS.map(() => 0);
async function rtToday(env, today) {
  const t1 = Date.now(), key = "https://luchit.app/live/_rt/" + today, kvKey = "lv:rt:" + today;
  let failed = null, kvFailed = false;
  const [rows, local, kept] = await Promise.all([
    realtime(env, { dimensions: [{ name: "minutesAgo" }, { name: "eventName" }], metrics: [{ name: "eventCount" }],
      dimensionFilter: { andGroup: { expressions: [REAL, { filter: { fieldName: "eventName", inListFilter: { values: RT_KEYS } } }] } }, limit: 400 }).catch(e => { failed = e; return null; }),
    caches.default.match(key).then(r => (r ? r.json() : null)).catch(() => null),
    env.ALERTS ? env.ALERTS.get(kvKey, "json").catch(() => { kvFailed = true; return null; }) : null]);   // not read: today's kept count is unknown, so it is not written over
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
    if (local || !kvFailed) try { await caches.default.put(key, new Response(body, { headers: { "content-type": "application/json", "cache-control": "max-age=172800" } })); } catch {}   // with neither copy read, seen holds only the last half hour
    if (env.ALERTS && !kvFailed && body !== JSON.stringify((kept && kept.m) || {}) && !(kept && Date.now() - kept.at < RT_KV_EVERY))
      await Promise.race([env.ALERTS.put(kvKey, JSON.stringify({ at: Date.now(), m: seen }), { expirationTtl: 172800 }), new Promise(r => setTimeout(r, 3e3))]).catch(() => {});
  }
  if (failed && !Object.keys(seen).length) throw failed;
  if (kvFailed && !local) throw new Error("today's kept count did not load");   // 30 minutes are not a day
  const o = {}; RT_KEYS.forEach((k, i) => { o[k] = Object.values(seen).reduce((t, v) => t + (Number(v[i]) || 0), 0); });
  // the same tally by hour of the Israel day, for the hours Google Analytics has not processed yet (the "today against yesterday" chart)
  const hf = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }); o.h = {}; RT_KEYS.forEach(k => { o.h[k] = Array(24).fill(0); });
  for (const [m, v] of Object.entries(seen)) { const p = {}; hf.formatToParts(m * 6e4).forEach(x => { p[x.type] = x.value; }); const h = Number(p.hour);
    if (p.year + "-" + p.month + "-" + p.day === today && h >= 0 && h < 24) RT_KEYS.forEach((k, i) => { o.h[k][h] += Number(v[i]) || 0; }); }
  o.at = rows ? Date.now() : (Math.max(0, ...Object.keys(seen).map(Number)) + 1) * 6e4;   // up to when this count is known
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
  const was = (cache && cache.weekly) || weekly;   // before the week is read again: the last copy of the two parts that come from the jobs document
  const [events, online, vToday, vYday, dly, wk, ps, rt, rty, hr, mn, J] = await Promise.all([
    safe(realtime(env, { dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: REAL, limit: 250 }), "events"),
    safe(onlineNow(env), "online"),
    safe(cfVisits(env, today), "visitsToday"), safe(cfYesterday(env, yday), "visitsYesterday"), safe(collectDaily(env), "daily"),
    safe(collectWeekly(env, today), "weekly"), playStatus(), safe(rtToday(env, today), "today"), safe(rtKept(env, yday), "yesterday tally"),
    safe(hourly(env, today, yday), "hourly"), safe(minutes30(env), "minutes"), jobsRead(env)]);
  // Play Console goes after the GA4 batch: started with it, it waited for one of the 6 connections a Worker opens at a time and ran out of time
  // without being slow (26.10)
  const rl = await playRelease(env), side = k => jobView(J, k) ?? ((lastGood && lastGood[k]) || null), win = k => (jobView(J, k) || (was && was[k]) || null);
  // a quota error counts only when this request's own calls met it, not one a collector remembers from an earlier request
  const own = { ...errors, ...(dly && !dly.cached ? dly.errors : {}), ...(wk && !wk.cached ? wk.errors : {}) };
  Object.assign(errors, dly?.errors || {}, jobErrors(J), wk?.errors || {});
  // a spent quota (tokens per hour or day) stops the asking for 5 minutes; "too many at once" is over in seconds, so it is a failed part like any
  // other: that part keeps its last numbers, the page names it, and it is asked again in a minute
  const quota = Object.values(own).some(m => /429|quota|Exhausted/i.test(m) && !/concurrent/i.test(m));
  if (quota) backoffUntil = Date.now() + 300e3;
  // the last numbers stand in only on the day they belong to: after midnight yesterday's "today" is not today's
  const prev = cache && cache.at && ilDay(Date.parse(cache.at)) === today ? cache : {};
  const strip = o => { if (!o) return null; const { errors: _e, cached: _c, ...rest } = o; return rest; };
  cache = { build: BUILD, day: today, cut: [...CUT], errors: quota ? { ga4: "מכסת Google מלאה, מוצגים נתונים אחרונים ויתעדכנו בעוד כמה דקות", ...errors } : errors, stale: quota, at: quota && cache && cache.at ? cache.at : new Date().toISOString(),
    online: online ?? (quota ? prev.online ?? null : null),
    events: events ? events.map(r => [r.dimensionValues[0].value, Number(r.metricValues[0].value)]).sort((a, b) => b[1] - a[1]) : (quota ? prev.events ?? null : null),
    rtToday: rt ?? prev.rtToday ?? null, rtYday: rty ?? prev.rtYday ?? null, visitsToday: vToday?.visits ?? prev.visitsToday ?? null, visitsYesterday: vYday?.visits ?? null,
    hourly: hr ?? (prev.hourly && prev.hourly.day === today ? prev.hourly : null), mins: mn ?? (quota ? prev.mins ?? null : null),
    // a collector that failed as a whole (no token) falls back to the last numbers it had; each carries its own dates
    seo: strip(side("seo")), daily: strip(dly || daily), weekly: wk || weekly ? { ...strip(wk || weekly), retWin: win("retWin"), leave: win("leave") } : null, play: ps, playAt: playSeen, release: rl, stats: side("stats"), rating: side("rating"), gaTz: side("gaTz") };
  cacheAt = Date.now(); return cache;
}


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
  const kv = env.ALERTS ? await env.ALERTS.get("lv:rev", "json") : null;
  const num = v => Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0, cnt = v => v == null || v === "" ? null : num(v);
  return { paying: num(kv && kv.paying), ils: num(kv && kv.ils), y: num(kv && kv.y) || null, at: kv && kv.at || null, keys: cnt(kv && kv.keys), active: cnt(kv && kv.active), note: cut(kv && kv.note, 160) };
}
async function goalsForPage(env) {
  try { const st = await goalsTick(env, { week: false }), err = await env.ALERTS.get(GOALS_ERR, "json").catch(() => null);
    const v = st ? gView(st, ilDay(Date.now())) : null; return v ? { ...v, err: err ? err.why : null } : err ? { err: err.why } : null; } catch { return undefined; }   // undefined: not read
}
// The day from which openings by automatic systems (Facebook's servers open every link posted there) are no longer counted as visits: the day this
// version goes up, which no one knows in advance. The Worker's clock writes it down on its first run and nothing overwrites it; the page reads it,
// and says nothing about the change until it is known.
const VISITS_KEY = "lv:visits-from";
let visitsDay = null;
async function visitsFrom(env, first) {
  if (visitsDay || !env.ALERTS) return visitsDay;
  const v = await env.ALERTS.get(VISITS_KEY);
  if (/^\d{4}-\d\d-\d\d$/.test(v || "")) return (visitsDay = v);
  if (first && v === null) { const day = ilDay(Date.now()); await env.ALERTS.put(VISITS_KEY, day); return (visitsDay = day); }
  return null;
}
// one part of the answer that comes from KV: when the read fails, the last good copy of that part stands in (or null, "not received", never an empty one)
const orLast = async (p, k) => { let v; try { v = await p; } catch {} return v === undefined ? (lastGood && lastGood[k]) ?? null : v; };
const DEADLINE = 25e3, LAST = "https://luchit.app/live/_last";
let lastGood = null;
// a new isolate starts from the data centre's copy of the last good answer: a part Google fails to send keeps its last numbers, as it already
// does within one isolate (keep() and the quota fallback), and a late answer has something to show. The weekly part checks its own
// window before it is used; the rest only from a copy of the same Israel day, since the daily parts carry no date of their own. 13.11: with
// Google failing, a new isolate showed empty cards.
async function seedFromCopy() {
  if (lastGood || cache) return;
  try {
    const r = await caches.default.match(LAST), o = r ? await r.json() : null; if (!o) return;
    if (!weekly && o.weekly) weekly = o.weekly;
    if (!o.at || ilDay(Date.parse(o.at)) !== ilDay(Date.now())) return;
    lastGood = o; cache = o; if (!daily && o.daily) daily = o.daily;
  } catch {}
}
// The last good answer as it stands, for the first seconds of an opening: a cold one asks about forty outside calls, and until they end the page shows
// this copy with its hour. Who is connected now is left out (an old count is not "now"), and what was ticked or answered since comes from KV.
async function keptData(env) {
  let o = lastGood;
  if (!o) try { const r = await caches.default.match(LAST); o = r ? await r.json() : null; } catch {}
  if (!o || !(Date.now() - Date.parse(o.at) < 2 * 864e5)) return new Response(null, { status: 204, headers: HEAD });
  const [done, acts] = await Promise.all([calDone(env).catch(() => o.calDone), actsRead(env).catch(() => o.acts)]);
  return json({ ...o, day: o.day || ilDay(Date.parse(o.at)), kept: true, online: null, mins: null, events: null, calDone: done, acts });
}
async function liveData(env, ctx) {
  let timer, failed = false;
  await seedFromCopy();
  const work = (async () => {
    // the small files from GitHub start first: if a request ever runs out of outside calls again, they are not the ones refused
    const files = Promise.all([getFlashes(), getMetrics(), getAuto(), getCal(), getQueue()].map(p => p.catch(() => null)));
    const c = await collect(env), [fl, mt, au, ca, qu] = await files;
    return { ...c, flashes: fl && fl.slice(0, 15), open: openFails, metrics: slimMetrics(mt), auto: slimAuto(au), cal: livePubs(slimCal(ca), qu, queueOk),
      calDone: await orLast(calDone(env), "calDone"), acts: await orLast(actsRead(env), "acts"), goals: await orLast(goalsForPage(env), "goals"), rev: await orLast(revForPage(env), "rev"),
      visitsFrom: await orLast(visitsFrom(env), "visitsFrom") };
  })();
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
  return keep ? json({ ...keep, day: keep.day || ilDay(Date.parse(keep.at)), late: true }) : failed ? json({ error: "unavailable" }, 502) : json({ error: "timeout" }, 504);
}

// the new screen (3.11.2026, spec in the measurement thread): one registry of metrics with their definitions, sources and owners, one status engine,
// three lenses (CEO, division, department) and a drill-down panel, reading the same /live/data. Served at /live since Dudu's second "שחרר" of 3.11.2026; the
// page before it (/live/v1) was taken down on 25.12.2026. String.raw keeps the page's backslashes as written; the page holds no backtick and no "${".
const PAGE2 = String.raw`<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><meta name="color-scheme" content="light dark"><meta name="theme-color" media="(prefers-color-scheme: light)" content="#F3F5F9"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0F131B"><title>לוחית · מצב העסק</title><link rel="icon" href="https://luchit.app/icon-192.png"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin><link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Assistant:wght@400;600;700;800&family=IBM+Plex+Mono:wght@600;700&display=swap">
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
table.t{border-collapse:collapse;width:100%;font-size:13px}.t th{text-align:right;color:var(--muted);font-weight:400;font-size:13px;padding:5px 6px;border-bottom:1px solid var(--prev)}.t td{padding:6px 6px;border-bottom:1px solid var(--soft2);vertical-align:top}.t td.n,.t th.n{text-align:left;direction:ltr;white-space:nowrap}.t small{font-size:12px}.t td.w{min-width:120px}.tw{overflow-x:auto}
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
.d-plate .il{background:#1F4FB4;color:#fff;width:30px;display:flex;flex-direction:column;align-items:center;justify-content:center;font:700 .75rem/1 "IBM Plex Mono",ui-monospace,monospace;gap:3px}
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
.mins-x{display:flex;justify-content:space-between;font-size:.75rem;color:var(--fa);direction:ltr}
.live .f{font-size:.8rem;color:var(--fa);margin-top:auto}
.d-home a.more{display:inline-block;align-self:flex-start;padding:0;border:0;border-radius:0;background:none;text-align:start;color:var(--link);font-weight:600;font-size:.88rem}
/* period tag: says when a card's window is not the screen's window */
.ptag{display:inline-block;font-size:.75rem;font-weight:600;color:var(--warn);background:var(--warn-bg);border-radius:6px;padding:0 6px;white-space:nowrap}
.k-gn{font-size:.82rem;color:var(--muted)}
.d-low.l5{grid-template-columns:1.15fr 1fr 1.15fr}
.d-stack{display:flex;flex-direction:column;gap:12px;min-width:0}
/* a state row: a dot with a shape, a sentence, a tag */
.sr{display:flex;gap:10px;align-items:flex-start;padding:8px 0;border-bottom:1px solid var(--line)}
.sr:last-child{border-bottom:0}
.sd{width:20px;height:20px;border-radius:50%;flex:none;display:inline-flex;align-items:center;justify-content:center;font-size:.75rem;font-weight:800;margin-top:1px}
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
/* ---- live-79 (24.12.2026, the end-to-end check): contrast, tables, the goal of each week, one strip above everything, the card of the funnels ---- */
html.v3{--ok:#197B45;--fa:#687080;--app:#2350C0;--site:#9DB5EC}
@media(prefers-color-scheme:dark){html.v3{--ok:#5CC98A;--fa:#8790A2;--app:#8FB0F5;--site:#3D5594}}
html.v3 .axis{direction:ltr}
html.v3 .kv li b,html.v3 .kv li b small,html.v3 .rg-t td{unicode-bidi:plaintext}
html.v3 .kv li b{overflow-wrap:anywhere}
html.v3 .tb th.r,html.v3 .tb td.r{padding-inline-start:12px}
@media(max-width:480px){html.v3 .lfc .d-h{display:block}html.v3 .lfc .d-h small{display:block}}
@media(max-width:380px){html.v3 .rg-t .flat{white-space:normal}html.v3 .rg-t th,html.v3 .rg-t td{padding-inline:3px}}
@media(min-width:721px) and (max-width:979px){html.v3 .live{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);column-gap:40px;align-items:start}html.v3 .live>*{grid-column:1}html.v3 .live .lv-ev{grid-column:2;grid-row:1/span 5;align-self:center;border-top:0;margin:0;padding:0}}
html.v3 .meta.old .dot{background:var(--ink3)}
html.v3 .sm5{display:block;color:var(--muted);font-size:.78rem}html.v3 .h45{font-size:.88rem;margin:16px 0 2px}
html.v3 .tb.rw td small{display:block;color:var(--muted);font-size:.78rem;font-weight:400}
html.v3 .nw{white-space:nowrap}
main.qm .tk .dn{color:var(--ok)}
html.v3 .meta.stale .dot{background:var(--warn)}
html.v3 .meta .lk{background:none;border:0;padding:0;color:var(--link);font-weight:600;text-decoration:underline;cursor:pointer}
html.v3 main.qm .card .lk{background:none;border:0;padding:0;color:var(--link);font-weight:600;text-decoration:underline;cursor:pointer}
html.v3 .d-dr .o7{order:7}
html.v3 .split{background:var(--soft2)}
html.v3 .d5b a{color:var(--link)}
html.v3 .irow{grid-template-columns:minmax(0,1fr) fit-content(46%)}
html.v3 .irow .vl small,html.v3 .irow .ptag{white-space:normal}
html.v3 .irow:has(+.d5),html.v3 .ird:has(+.d5){border-bottom:0}
html.v3 .irow .nm small .pv{display:block}
html.v3 .ptag{color:var(--muted);background:var(--soft2);white-space:normal}
html.v3 .oq .q{display:block;padding:0;background:none}
html.v3 i.sq{display:inline-block;width:11px;height:11px;border-radius:3px;background:var(--bm);margin-inline-end:7px}html.v3 i.sq.a{background:var(--link)}
html.v3 .d-big .v small.atl{margin-inline:0 6px}
html.v3 .d5b .g2{grid-template-columns:minmax(0,1fr)}
/* what waits: the whole sentence in two lines, a count beside the group's name; the full button only on what waits now */
html.v3 .td .w2{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
html.v3 .cnt{display:inline-block;background:var(--soft2);color:var(--fg);border-radius:99px;padding:0 7px;margin-inline-start:4px}
html.v3 .tk .btn{min-height:40px;font-size:.88rem}html.v3 .tk .btn.sec{background:none;color:var(--fg);border:1px solid var(--ink3)}html.v3 .tk .bt{gap:8px 16px}
html.v3 .tk .er{color:var(--bad);font-size:.85rem;font-weight:600}
/* the strips above everything */
html.v3 .wstrip{display:flex;align-items:center;gap:10px;margin:0;background:var(--ys);border-radius:14px;padding:10px 14px;font-size:.95rem;color:var(--fg);text-decoration:none}
html.v3 .wstrip>b{font-size:1.25rem;font-weight:800;flex:none}html.v3 .wstrip>span{min-width:0}
html.v3 .wstrip>i{font-style:normal;margin-inline-start:auto;color:var(--link);font-weight:600;font-size:.88rem;flex:none}
html.v3 .wstrip.bad{background:var(--bad-bg)}html.v3 .wstrip.bad>b{color:var(--bad)}
html.v3 .wstrip.ms{background:var(--soft2)}html.v3 .wstrip.ms>b{color:var(--muted)}
/* the weeks: where there is a goal the number stands at the foot of its bar, so that the dashed line of the goal never crosses it */
html.v3 .wb.sm{padding-left:0 !important}
html.v3 .wb-c.in .wb-v{position:absolute;inset:auto 0 5px;text-align:center;background:none;z-index:3;color:var(--fg);padding:0}html.v3 .wb-c.in.cur .wb-v{color:var(--card)}
html.v3 .wb-t{position:absolute;left:50%;transform:translateX(-50%);width:min(100%,84px);height:0;border-top:2px dashed var(--fg);z-index:2;opacity:.75}
html.v3 .cum.hw .k-gn{max-width:75ch}
/* the dot beats only while the count is fresh */
html.v3.onl-old .pulse{background:var(--fa)}html.v3.onl-old .pulse::after{display:none}
/* where people leave */
.lfc{gap:12px}.lf-t{margin:0;font-size:1rem;max-width:80ch}
.lf2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:18px 40px;align-items:start}
.lf2 h4{margin:0 0 8px;font-size:.95rem}.lf2 h4 small{font-weight:400;color:var(--muted);font-size:.85rem;margin-inline-start:4px}
.lf-s{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 12px;align-items:end}
.lf-s .t,.lf-l .t{font-weight:600;font-size:.95rem;min-width:0}.lf-s .t small,.lf-l .t small{display:block;font-weight:400;color:var(--muted);font-size:.82rem}
.lf-s .v{font-weight:800;font-size:1.1rem;white-space:nowrap;text-align:left}.lf-s .v small{font-weight:400;font-size:.82rem;color:var(--muted)}.lf-s .v em{font-style:normal;font-weight:400;font-size:.9rem;margin-inline-start:6px}
.lf-b{grid-column:1/-1;height:12px;border-radius:4px;background:var(--soft2);overflow:hidden}.lf-b i{display:block;height:100%;border-radius:4px;background:var(--link)}
.lf-d{display:flex;gap:8px;margin:7px 0 9px;font-size:.88rem;color:var(--muted)}.lf-d i{font-style:normal;color:var(--ink3)}.lf-d b{color:var(--fg)}
.lf-d.mst span{background:var(--ys);color:var(--fg);border-radius:7px;padding:0 8px}
.lf-l{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:3px 12px;align-items:start;border-top:1px solid var(--line);margin-top:11px;padding-top:9px}
.lf-l .v{font-weight:800;font-size:1.1rem;text-align:left}.lf-l .v small{display:block;font-weight:400;font-size:.82rem;color:var(--muted)}
.lfc .up{color:var(--ok);font-weight:600}.lfc .down{color:var(--bad);font-weight:600}
/* touch: bigger hit areas, same look */
html.v3 .qseg a,html.v3 .d-h a,html.v3 .d-crumb a,html.v3 .foot a,html.v3 .onl,html.v3 .d5>summary,html.v3 .ird>summary{position:relative}
html.v3 .qseg a::after,html.v3 .d-h a::after,html.v3 .d-crumb a::after,html.v3 .foot a::after,html.v3 .onl::after{content:"";position:absolute;inset:-10px -4px}
html.v3 .d5>summary::after,html.v3 .ird>summary::after{content:"";position:absolute;inset:-11px 0}
/* charts with nine bars and more: every second label */
@media(max-width:979px){html.v3 .rg .bars .b:first-child:nth-last-child(n+9):nth-last-child(even) :is(.v,.l),html.v3 .rg .bars .b:first-child:nth-last-child(n+9)~.b:nth-last-child(even) :is(.v,.l){visibility:hidden}}
@media(max-width:720px){html.v3 .d-hero,html.v3 .d-hero.h5{grid-template-columns:minmax(0,1fr)}.lf2{grid-template-columns:minmax(0,1fr);gap:20px}html.v3 .d-path-h span{display:block}html.v3 .wb-c.in .wb-v{font-size:.82rem}html.v3 .d-kpi .k-goal .k-gt{white-space:normal}}
@media(max-width:480px){html.v3 .rg-t tr>:nth-child(3):nth-last-child(3){display:none}html.v3 .rg-t th,html.v3 .rg-t td{padding-inline:4px}}
@media(max-width:400px){html.v3 .qseg a{padding-inline:12px}}
@media(max-width:380px){html.v3 .wb{gap:5px}}
@media(max-width:340px){html.v3 .d-plate-w{flex-wrap:wrap}}
</style></head><body>
<header class="top">
 <div class="brand"><img class="lg" src="https://luchit.app/icon-192.png" alt="" width="38" height="38"><div class="bt"><span class="pl">לוחית</span><h1>מצב העסק</h1></div></div>
 <div class="per" id="per"></div>
 <a class="onl" id="onl" hidden></a>
 <span class="meta" id="meta"><span class="dot"></span>טוען</span>
 <select id="win" hidden class="wsel" aria-label="חלון זמן"><option value="week">שבוע</option><option value="m28">28 ימים</option><option value="today">היום</option></select>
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
const QF="2026-10-21",QE="2026-11-22";
const N={compare_view:"הצגת השוואה (שניים או יותר)",compare_year:"החלפת שנת הדגם בהשוואה",compare_save:"שמירת השוואה",share_other:"שיתוף אחר (האפליקציה, שוק הרכב או רשימת רכבים)",svc_line_open:"פתיחת שורת מרווח הטיפולים בסקירה",lookup_auto_retry:"בדיקה חוזרת אוטומטית כשהחיבור חזר",inspect_fake_door:"לחיצה על «לקבוע בדיקה במכון» (דלת מדומה)",inspect_fake_door_view:"הצגת «לקבוע בדיקה במכון» (דלת מדומה)",car_lookup:"בדיקת רכב",alert_ask:"בקשת תזכורות ברגע «הרכב שלי»",cf_doc_cancel:"סגירת בורר הקבצים בלי מסמך",cf_doc_tap:"לחיצה על כפתור המסמך בתיק",ask_gauge:"המחיר המבוקש מול הטווח המשוער",match_check:"בדיקת הרכב מול הרישום (שלדה, צבע, דלק)",km_check:"בדיקת הק״מ בלוח מול הטסט האחרון",seller_msg:"הודעה מוכנה למוכר (פתיחה, שליחה או העתקה)",transfer_link:"בדיקה חיצונית לפני העברת בעלות",transfer_check:"הוצג אם אפשר להעביר בעלות",buy_stage:"שלב קנייה הוצג או הוחלף",shared_next_check:"בדיקת רכב אחר מדוח שנשלח אליך",storage_restored:"שחזור רכבים שמורים מהגיבוי",storage_lost:"רכבים שמורים לא נטענו (אין מקום)",car_save:"שמירת רכב ברשימה",share:"שיתוף (דוח רכב או השוואה)",compare_open:"השוואת רכבים",tab_view:"מעבר בין לשוניות",link_out:"לחיצה על קישור חיצוני",alerts_toggle:"הדלקה או כיבוי של התראות",alert_kind:"בחירת סוג התראה",upgrade_open:"פתיחת חלונית המנוי (PRO)",voice_search:"חיפוש בקול",bulk_check:"בדיקת כמה רכבים יחד",camera_scan:"סריקת לוחית במצלמה",buy_card_open:"לשונית «קנייה» נפתחה",settlement_shown:"הצגת הסדר פשרה",checklist_pdf:"הורדת רשימת בדיקה",doc_add:"הוספת מסמך לרכב",doc_exp:"תאריך תוקף למסמך (הוספה או שינוי)",doc_scan:"קריאת תאריך התוקף מהמסמך (בטלפון)",simple_view:"מעבר לתצוגה פשוטה",market_open:"פתיחת מסך שוק הרכב",demo_open:"פתיחת רכב לדוגמה",search_no_result:"חיפוש דגם בלי תוצאה",user_screenshot:"צילום מסך",first_open:"התקנה חדשה (פתיחה ראשונה)",lookup_repeat:"פתיחה חוזרת של רכב (רענון)",notif_open:"פתיחת התראה מהטלפון",notif_sent:"התראה שנשלחה לטלפון",web_hint_click:"לחיצה על כפתור של האפליקציה, או של דוח שהתקבל",biz_key_issued:"מפתח לסוחר הונפק",web_install_click:"מעבר מהאתר להתקנה",calendar_reminder_click:"הוספת תזכורת ליומן",link_landing:"כניסה לאתר מקישור",link_open:"פתיחת קישור באפליקציה",web_visit:"כניסה לאתר",referral_open:"פתיחה ראשונה אחרי התקנה מקישור ששותף",share_open:"לחיצה על שיתוף",nav:"מעבר בתפריט התחתון",cars_mode:"החלפת תצוגה ברכבים שלי",alert_item:"לחיצה על פריט במסך ההתראות",road_docs:"פתיחת מסמכים לנסיעה",history_pdf:"הפקת דוח היסטוריה (PDF)",mine_set:"פתיחת תיק לרכב שלי",mine_unset:"ביטול סימון הרכב שלי",car_unsave:"הסרת רכב מהרכבים שלי",home_open:"פתיחה מהאייקון במסך הבית (אתר)",plate_try:"התחילו להקליד מספר, או טעו באורך שלו",home_sheet:"הצעה באייפון להוסיף למסך הבית",first_save:"שמירת רכב ראשונה (ביום ההתקנה)",app_return:"חזרה לאפליקציה בשבוע הראשון",zombie_shown:"הצגת רכב שירד מהכביש וחזר",lookup_from_cache:"הצגת בדיקה שמורה (בלי חיבור)",buy_step_done:"סימון שלב ברשימת הקנייה",check_open:"פתיחת סעיף ברשימת הבדיקה",simple_more:"הרחבה בתצוגה הפשוטה",calendar_reminder_shown:"הצגת הצעה לתזכורת ביומן",car_nick:"כינוי לרכב",web_install_prompt:"הצגת הצעה להתקין (באתר)",svc_add:"רישום טיפול או קילומטראז' לרכב",svc_cal:"הטיפול הבא ליומן",trial_start:"התחלת ניסיון PRO",trial_end_shown:"הודעת סוף ניסיון PRO",upgrade_purchase_start:"התחלת רכישת PRO",update_prompt:"הצעה לעדכן גרסה",update_start:"התחלת עדכון גרסה",update_done:"התקנת עדכון גרסה",file_cta_shown:"הצגת השורה «פתיחת תיק» בסקירת הרכב",exp_expose:"הצגת נוסח בניסוי",js_error:"שגיאת קוד באתר או באפליקציה",lookup_abort:"בדיקה שבוטלה באמצע",lookup_failed:"בדיקה בלי תוצאה (גם מספר שלא קיים)",lookup_slow:"בדיקה איטית (הופיעה הודעת המתנה)",lookup_timeout:"בדיקה שלא הסתיימה בזמן",app_exception:"קריסה של האפליקציה",newsletter_confirm:"אישור הרשמה למגזין",b2b_lead_submit:"פנייה עסקית מהאתר"};
const AUTO={session_start:"פתיחה (אוטומטי)",user_engagement:"זמן שימוש (אוטומטי)",screen_view:"מעבר מסך באפליקציה (אוטומטי)",page_view:"צפייה בדף (אוטומטי)",first_visit:"כניסה ראשונה לאתר (אוטומטי)",app_remove:"הסרת האפליקציה (אוטומטי)",app_update:"עדכון האפליקציה (אוטומטי)",os_update:"עדכון מערכת בטלפון (אוטומטי)",app_clear_data:"ניקוי נתוני האפליקציה (אוטומטי)",firebase_campaign:"פתיחה מקמפיין (אוטומטי)",notification_receive:"קבלת התראה (אוטומטי)",notification_open:"פתיחת התראה (אוטומטי)",notification_dismiss:"סגירת התראה (אוטומטי)",notification_foreground:"התראה כשהאפליקציה פתוחה (אוטומטי)",screen_view_web:"מעבר מסך (אוטומטי)",scroll:"גלילה בדף (אוטומטי)",click:"לחיצה על קישור יוצא (אוטומטי)",form_start:"התחלת מילוי טופס (אוטומטי)",form_submit:"שליחת טופס (אוטומטי)",file_download:"הורדת קובץ (אוטומטי)",view_search_results:"תוצאות חיפוש באתר (אוטומטי)",video_start:"התחלת וידאו (אוטומטי)",in_app_purchase:"רכישה באפליקציה (אוטומטי)"};
const KIND={source_down:"משרד התחבורה לא ענה",offline:"לא התקבלה תשובה (חיבור או זמן המתנה)",devoff:"הטלפון היה בלי רשת (לא נספר ביעד)",not_found:"מספר שלא נמצא במאגר (טעות הקלדה, רכב חדש שעוד לא נכנס, או רכב שלא מתפרסם)",net_err:"החיבור למאגרי משרד התחבורה נכשל",js_err:"תקלה בקוד שלנו בזמן הבדיקה","(not set)":"לא ידוע"};
const FK={data:"נתונים",infra:"תשתית",content:"תוכן",release:"שחרור",experiment:"ניסוי",reviews:"ביקורות",ceo:"מנכ״ל"};
const VIA={img:"תמונה",full:"תמונה מלאה",pdf:"PDF",txt:"טקסט",cmp:"השוואה",qr:"קוד QR"};
const ST={ok:["ביעד","✓"],warn:["לשים לב","!"],bad:["מתחת ליעד","✕"],early:["מוקדם לשפוט","◷"],nodata:["אין נתון","?"],cal:["עוד לא נשפט","·"],wait:["ממתין","◷"],ref:["בלי יעד","·"],live:["עכשיו","●"]};
const RANK={bad:0,nodata:1,warn:2};
const RS={draft:["טיוטה בקונסול","wait"],not_sent_for_review:["מוכנה, עוד לא נשלחה לבדיקה","wait"],in_review:["בבדיקה של גוגל","wait"],approved_not_published:["אושרה, מחכה שתפרסם","wait"],not_approved:["נדחתה בבדיקה","bad"],published:["פורסמה","ok"]};
// the bots board: each scheduled workflow's name and group
const BN={"alert-daily.yml":["צלצול הבוקר של ההתראות","ניטור"],"live-watch.yml":["שומר הדשבורד","ניטור"],"web-watch.yml":["שומר האתר היומי","ניטור"],"explore.yml":["הסיור השבועי באפליקציה","ניטור"],"site-smoke.yml":["בדיקת האתר החי","ניטור"],"data-guard.yml":["שומר הנתונים","ניטור"],"data-truth.yml":["בדיקת אמת מול משרד התחבורה","ניטור"],"ministry-watch.yml":["שומר מאגרי משרד התחבורה","ניטור"],"ministry-pulse.yml":["דופק משרד התחבורה","ניטור"],"release-watch.yml":["שומר הקריסות אחרי שחרור","ניטור"],"release-guard.yml":["שומר הגרסה החדשה","ניטור"],"app-guardian.yml":["שומר העיצוב באפליקציה","ניטור"],"ui-guardian.yml":["שומר העיצוב","ניטור"],"copy-audit.yml":["בדיקת הנוסח השבועית","ניטור"],"notes-draft.yml":["טיוטת הערות השחרור","פריסה"],"reviews-monitor.yml":["שומר הביקורות","ניטור"],
 "catalog.yml":["קטלוג הדגמים","נתונים"],"fuel.yml":["מחיר הדלק","נתונים"],"market.yml":["נתוני השוק","נתונים"],"models.yml":["שמות הדגמים","נתונים"],"modelstats.yml":["סטטיסטיקת הדגמים","נתונים"],"own-data.yml":["העתק נתוני הבעלות","נתונים"],"settlements.yml":["הסדרי פשרה","נתונים"],"zombie.yml":["גלאי רכבים שחזרו לכביש","נתונים"],"vanished.yml":["רכבים שנעלמו מהמאגר","נתונים"],
 "seo-data.yml":["צילום נתוני SEO","גוגל"],"seo-daily.yml":["סיכום SEO שבועי","גוגל"],"seo-check.yml":["בדיקת SEO","גוגל"],"seo-publish.yml":["פרסום SEO אוטומטי","גוגל"],
 "magazine.yml":["המגזין","תוכן ושיווק"],"pages-rebuild.yml":["בנייה מחדש של עמודי הדגמים","תוכן ושיווק"],"magazine-launch.yml":["השקות במגזין","תוכן ושיווק"],"magazine-unpublish.yml":["הסרת כתבה מהמגזין","תוכן ושיווק"],"social-publish.yml":["הפרסום האוטומטי לפייסבוק ואינסטגרם","תוכן ושיווק"],"camp-data.yml":["צילום נתוני הקמפיינים","תוכן ושיווק"],"competitor-check.yml":["בדיקת המתחרים החודשית","תוכן ושיווק"],"kit-draft.yml":["טיוטת ערכת התוכן השבועית","תוכן ושיווק"],"kit-qa.yml":["הבדיקה הוויזואלית של ערכת התוכן","תוכן ושיווק"],"weekly-analytics.yml":["הדוח השבועי","תוכן ושיווק"],
 "web-deploy.yml":["פריסת האתר","פריסה"],"workers-deploy.yml":["פריסת ה-Workers","פריסה"],"ship-tail.yml":["זנב השחרור (העלאה ל-Alpha)","פריסה"]};
const BD={"copy-audit.yml":"פעם בשבוע: קורא את כל הנוסח בעברית באפליקציה, באתר ובדף החנות, ומסמן ניסוח לא אחיד, הבטחה שלא מתקיימת, פנייה במגדר או שגיאת כתיב. רק מציע, לא משנה כלום.","notes-draft.yml":"כשמכינים גרסה חדשה: כותב טיוטה בעברית להערות השחרור ב-Google Play מתוך השינויים. רק טיוטה, לא נשלחת לבד.","kit-draft.yml":"ביום רביעי בלילה: טיוטה של טקסטי ערכת התוכן השבועית מהעובדות המאומתות.","kit-qa.yml":"אחרי שערכת התוכן נכנסת לתור הפרסום: בדיקה של כל תמונה ופריימים מהסרטון: טקסט חתוך, טעות כתיב, תג חסר או לוחית שאינה לדוגמה.","competitor-check.yml":"פעם בחודש: שינויים אצל אפליקציות ושירותים דומים (מחיר, התראות, גרסה חדשה), רק עם מקור.","app-guardian.yml":"כל לילה: פותח את האפליקציה האמיתית על אנדרואיד 12 ו-15, בכמה גדלי מסך וגופן, ובודק שכל מסך במקום.","ui-guardian.yml":"כל לילה: עובר בדפדפן על כל המסכים באפליקציה ובאתר, בטלפון, בטאבלט ובמחשב, בהיר וכהה.","alert-daily.yml":"הודעת הבוקר בטלגרם, אחת ביום: תקלות ואיך הסתיימו, מה חדש ומה מחכה להחלטה.","live-watch.yml":"בודק כל חצי שעה שהדשבורד הזה עונה, ומעדכן את לוח הבוטים.","web-watch.yml":"פעם ביום: מהירות האתר בטלפון וזמן הטעינה האמיתי, ובדיקה שצינור הנתונים (אנליטיקס מול Cloudflare) תקין.","site-smoke.yml":"פותח את האתר החי בדפדפן אמיתי, בודק רכב ודפים מרכזיים, ועוקב אחרי תוקף האבטחה והדומיין.","data-guard.yml":"משווה כל יום את מבנה מאגרי משרד התחבורה לבסיס שמור, ועוצר בניית גרסה כשמשהו נשבר.","data-truth.yml":"פותח מדגם של כ-40 רכבים באתר כמו משתמש, ומשווה כל לשונית למאגר של משרד התחבורה.","ministry-watch.yml":"פעם ביום: המאגרים של משרד התחבורה שהאפליקציה קוראת זמינים ועודכנו.","ministry-pulse.yml":"כל חצי שעה: בודק שמשרד התחבורה עונה לבדיקת רכב, ומתריע כשהוא לא עונה פעמיים ברצף.","release-watch.yml":"72 שעות אחרי שגרסה מגיעה ל-Google Play: קריסות ותקיעות חדשות באותה גרסה.","release-guard.yml":"ביום 1, 3 ו-7 אחרי גרסה חדשה: משווה את השימוש לגרסה הקודמת, לכל 100 בדיקות.","reviews-monitor.yml":"פעם ביום: ביקורות חדשות של 1 עד 3 כוכבים וחריגות בקריסות, לטלגרם.",
 "catalog.yml":"בונה את קטלוג הדגמים להשוואה מנתוני משרד התחבורה.","fuel.yml":"מחיר הדלק המפוקח, לחישובי העלות.","market.yml":"נתוני השוק החודשיים ממשרד התחבורה.","models.yml":"שמות הדגמים בעברית, מהרישוי.","modelstats.yml":"סטטיסטיקה לכל דגם, פעם בחודש.","own-data.yml":"העתק יומי של קובץ היסטוריית הבעלות.","settlements.yml":"רשימת הסדרי הפשרה שהאפליקציה קוראת מהאתר, פעם בשבוע.","zombie.yml":"פעם בחודש: רכבים שירדו מהכביש וחזרו.","vanished.yml":"פעמיים בשבוע: רכבים שנעלמו מהמאגר הפעיל, עם הפרטים האחרונים שלהם.",
 "seo-data.yml":"צילום יומי מ-Search Console: חיפושים, דפים ומצב האינדוקס, והתראה כשמספר הדפים בגוגל יורד.","seo-daily.yml":"פעם בשבוע, בבוקר יום שני: סיכום החיפוש בגוגל ואזכורים חדשים של luchit.app ברשת, לסבב השבועי של ה-SEO.","seo-check.yml":"בדיקות SEO לאתר על כל שינוי.","seo-publish.yml":"מפרסם שינויי SEO שהוכנו מראש, אחרי כיום, כשכל הבדיקות עוברות.",
 "magazine.yml":"כתבת נתונים שבועית (חמישי) וכתבה חודשית (ב-6 בחודש) במגזין.","pages-rebuild.yml":"ביד, ולבד פעם בשנה ב-1 בינואר: בונה מחדש את עמודי הדגמים, המותגים והבדיקות מ-main, בודק ומעלה.","magazine-launch.yml":"מאתר השקות דגמים, בונה כתבת השקה מההודעה הרשמית ומהנתונים, ומפרסם רק אם כל הבדיקות עברו.","magazine-unpublish.yml":"ביד בלבד: מסיר כתבה מהמגזין ומשאיר בכתובת דף הסרה.","social-publish.yml":"מפרסם את ערכת התוכן השבועית לעמוד הפייסבוק ולאינסטגרם, לפי התור.","camp-data.yml":"צילום שבועי של מה שכל נושא קמפיין הביא.","weekly-analytics.yml":"הדוח השבועי בטלגרם: מה מחכה להחלטה, 7 הימים האחרונים, חריגות והמגמה.","explore.yml":"פעם בשבוע: שימוש באפליקציה ובאתר כמו אדם סקרן, עם לוחיות לדוגמה בלבד, ורישום מה נראה שבור או מבלבל.",
 "web-deploy.yml":"בונה את האתר לפרסום.","workers-deploy.yml":"אחרי כל שינוי ב-main: מעלה את השרתים (הדשבורד, ההתראות והקישורים).","ship-tail.yml":"אחרי בניית גרסה: מעלה אותה ל-Alpha, מסנכרן את אנליטיקס ומדווח בהודעת הבוקר."};
// which department each bot reports to (by file first, then by its group)
const BDEPT={"data-guard.yml":"data","data-truth.yml":"data","ministry-watch.yml":"data","ministry-pulse.yml":"data","vanished.yml":"data","weekly-analytics.yml":"data","release-watch.yml":"release","release-guard.yml":"release","reviews-monitor.yml":"release","notes-draft.yml":"release","app-guardian.yml":"release","ui-guardian.yml":"release","copy-audit.yml":"release","explore.yml":"release","site-smoke.yml":"release"};
const GDEPT={"ניטור":"ops","נתונים":"data","גוגל":"seo","תוכן ושיווק":"marketing","פריסה":"ops","אחר":"ops"};
const FDEPT={data:"data",infra:"ops",content:"marketing",release:"release",experiment:"release",reviews:"release",ceo:"strategy"};
const every=p=>!p?"אחרי כל שחרור":p<=15?"כל רבע שעה":p<=30?"כל חצי שעה":p<=60?"כל שעה":p<=13*60?"כמה פעמים ביום":p<=1500?"פעם ביום":p<=10600?"פעם בשבוע":"פעם בחודש";
// off / failed / unread / never / skipped / cancelled / running now (the board is written by the run in progress, so its own time is the previous run's) / late / ok
const bst=o=>o.s==="off"?["early","כובה בכוונה"]:o.c==="failure"||o.c==="timed_out"?["bad","נכשל"]:o.c==="unread"?["nodata","לא נקרא"]:o.c==="none"?["early","עוד לא רץ"]:o.c==="skipped"?["early","דילג, לא היה צורך"]:o.c==="cancelled"?["warn","בוטל"]:o.run?["ok","רץ עכשיו"]:o.p&&o.t&&Date.now()-Date.parse(o.t)>(o.p+Math.max(90,o.p*.25))*60e3?["warn","באיחור"]:["ok","תקין"];

const $=i=>document.getElementById(i);
const n=x=>x==null||!isFinite(x)?"-":Math.round(x).toLocaleString("en-US");
const n1=x=>x==null||!isFinite(x)?"-":(Math.round(x*10)/10).toLocaleString("en-US");
const pc=x=>x==null||!isFinite(x)?"-":n1(x)+"%";
const esc=t=>String(t==null?"":t).replace(/[<>&"]/g,c=>({"<":"&lt;",">":"&gt;","&":"&amp;",'"':"&quot;"})[c]);
const TOUT=/abort|timed? ?out/i,whyT=w=>TOUT.test(w||"")?"לא ענה בזמן. ייבדק שוב בעוד כמה דקות":(w||"");
const dm=s=>{const p=String(s||"").slice(0,10).split("-");return p[2]?Number(p[2])+"."+Number(p[1]):"-"};
// the day the site stopped counting openings by automatic systems (Facebook's servers open every link that is posted on it), as the Worker wrote it down
// (visitsFrom; ctx() sets it, "" until it is known). A comparison of visits with this day inside shows the counting too, so a fall in it is not
// coloured, and says why
let VBRK="";
const vbrk=(from,to)=>from<VBRK&&VBRK<=to;
const rng=w=>w?dm(w[0])+" עד "+dm(w[1]):"";
const addD=(d,k)=>new Date(Date.parse(d+"T12:00:00Z")+k*864e5).toISOString().slice(0,10);
const between=(a,b)=>Math.round((Date.parse(b+"T12:00:00Z")-Date.parse(a+"T12:00:00Z"))/864e5);
const today=()=>new Date().toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"});
const chip=(s,w)=>'<span class="chip s-'+s+'"><i aria-hidden="true">'+ST[s][1]+'</i>'+(w||ST[s][0])+'</span>';
const dot=s=>'<span class="s-'+s+'" title="'+ST[s][0]+'"></span>';
// the 90% range of a share (Wilson), in percent: a count of a few cases says little
// the upper end of a count's 90% range, widened by how much the metric scatters by itself (the board's gPois)
const poh=(x,f)=>{const y=x+1,h=y*Math.pow(1-1/(9*y)+1.645/(3*Math.sqrt(y)),3);return x+(h-x)*Math.sqrt(Math.max(1,f||1))};
const wil=(a,m)=>{if(!m)return [null,null];const p=a/m,z=1.645,d=1+z*z/m,c=(p+z*z/(2*m))/d,h=z*Math.sqrt(p*(1-p)/m+z*z/(4*m*m))/d;return [Math.max(0,c-h)*100,Math.min(1,c+h)*100]};
const pvw=x=>x==null?"":' <small class="flat">(שבוע קודם '+n(x)+")</small>",campN=a=>Object.values(a&&a.camp||{}).reduce((x,y)=>x+y,0),othN=a=>Math.max(0,a.all-a.store-campN(a)-(a.siteOnly||0)-(a.none||0));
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
const SL={ai:"עוזרי AI (ChatGPT ודומיהם)",google:"חיפוש בגוגל",search:"מנועי חיפוש אחרים",direct:"ישירות לאתר (הקלדה, סמל במסך הבית, או קישור בלי סימון)",site:"דפים אחרים שלנו (דגמים, מגזין)",unknown:"לפני 20.10, כשהמקור עוד לא נמדד",app:"באפליקציה (בלי פירוט מקור)",share:"קישורים ששותפו (רכב או השוואה)",tiktok:"טיקטוק",instagram:"אינסטגרם",facebook:"פייסבוק",linkedin:"לינקדאין",youtube:"יוטיוב",whatsapp:"וואטסאפ",newsletter:"המיילים שלנו (מגזין וחתימה)",press:"כתבות",embed:"תיבת הבדיקה באתרים אחרים",dealer:"סוחרים",qr:"קוד QR",other:"אתרים אחרים",store:"חיפוש ב-Google Play",fromsite:"דרך האתר (כפתור ההורדה)",nolink:"ישירות לאתר (הקלדה, סמל במסך הבית, או קישור בלי סימון)"};
const TOP={bio:"קישור בביו",signature:"חתימת המייל",post:"פוסט",message:"הודעה",magazine:"גיליון המגזין",article:"כתבה",qr:"קוד QR",dealer:"סוחר",market:"פוסט על השוק",offroad:"פוסט על רכבים שירדו מהכביש",one_line:"פוסט בשורה אחת",fb_group:"קבוצת פייסבוק",fb_groups:"קבוצות פייסבוק",friend_post:"פוסט של חבר",personal_post:"פוסט אישי",ig_bio:"קישור בביו",conference:"כנס",seller_q:"פוסט: שאלות למוכר",km_test:"פוסט: הק״מ בטסט",xfer_check:"פוסט: לפני העברת בעלות",home_checks:"פוסט: מה לבדוק בבית",fb_group_mosachnikim:"קבוצת מוסכניקים"};
// a link of ours (network|topic) by a name a person reads. The groups' own names stay in marketing's file: a recall post and a post in one group are named by rule
const PRESS={queenoftheroad:"מלכת הכביש",auto:"אוטו",evm:"EV Magazine",yad:"מגזין יד2",ice:"אייס",cartube:"קארטיוב",thecar:"TheCar",speedometer:"ספידומטר",kvishim:"כבישים",evsix:"EV360",evclub:"מועדון הרכב החשמלי",moto:"מוטו מגזין",autoboom:"Autoboom",rechev:"רכב חשמלי",goelectric:"העמותה לרכב חשמלי"};
// every tag that belongs to a Facebook group: a post in it, the group itself, or the older shared tag
const isFbg=k=>/^facebook\|(fbg_|fb_groups?(_|$))/.test(k);
// a tag of a group post that no rule below can name joins the shared row
const fbFam=k=>isFbg(k)&&!/\|(fbg_(rc|st|rm|km|r)_.|fb_group_.)/.test(k)?"facebook|fb_groups":k;
const FBK={rc:"פוסט ריקול",r:"פוסט ריקול",st:"פוסט הסדר פשרה",rm:"פוסט תזכורות",km:"פוסט ק״מ"},MDL={konaev:"Kona EV",itwenty:"i20",ixfive:"ix35",rav:"RAV4",ioniq:"Ioniq 5",santafe:"Santa Fe",byd:"BYD",mg_four:"MG4",camry_il:"Camry IL"},mdl=t=>MDL[t]||t.split("_").map(x=>MDL[x]||x.charAt(0).toUpperCase()+x.slice(1)).join(" ");
function linkNm(k){const i=k.indexOf("|"),sr=k.slice(0,i),t=k.slice(i+1),bd=x=>'<bdi dir="ltr">'+esc(x)+"</bdi>";
 if(t==="fb_groups")return "קבוצות פייסבוק";const g=/^fbg_(rc|st|rm|km|r)_(.+)$/.exec(t);if(g)return FBK[g[1]]+", "+bd(mdl(g[2]));const wa=/^wa_([a-z]+)_[a-z]$/.exec(t);if(wa)return "קבוצת וואטסאפ, "+bd(mdl(wa[1]));if(/^fb_group_/.test(t)&&!TOP[t])return "קבוצה: "+bd(t.slice(9));
 if(sr==="embed")return SL.embed;if(sr==="press")return "כתבה: "+(PRESS[t]?esc(PRESS[t]):bd(t));return esc(SL[sr]||sr)+" · "+(TOP[t]||"פוסט/קבוצה: "+bd(t))}
// small building blocks of markup
const kv=(l,v,sub)=>"<li><span>"+l+(sub?"<small>"+sub+"</small>":"")+"</span><b>"+v+"</b></li>";
const tbl=(heads,rows,cls)=>rows.length?'<div class="tw"><table class="t'+(cls?" "+cls:"")+'"><thead><tr>'+heads.map((h,i)=>"<th"+(i?' class="n"':"")+">"+h+"</th>").join("")+"</tr></thead><tbody>"+rows.map(r=>'<tr><td class="w">'+r[0]+"</td>"+r.slice(1).map(x=>'<td class="n">'+x+"</td>").join("")+"</tr>").join("")+"</tbody></table></div>":'<p class="note">אין נתונים</p>';
const note=t=>t?'<p class="note">'+t+"</p>":"";
// a column chart of a few weeks: the app below, the site above, a goal line where there is one; the last column is the window shown
function bars(cols,opts){const o=opts||{},H=o.h||(o.sm?92:140),mx=Math.max(1e-9,...cols.map(c=>Math.max(c.v||0,c.g||0))),k=cols.length;if(!k)return "";
 return '<div class="bars'+(o.sm?" sm":"")+'" style="height:'+(H+20)+'px" role="img" aria-label="'+esc(cols.map(c=>c.l+": "+n(c.v)).join(", "))+'">'+cols.map((c,i)=>{const v=c.v||0,s=Math.min(v,c.s||0),a=v-s,ha=a?Math.max(2,a/mx*H):0,hs=s?Math.max(2,s/mx*H):0;
 return '<div class="b'+(i===k-1?" cur":"")+'"><span class="v">'+(o.fmt||n)(c.v)+'</span>'+(hs?'<i class="w" style="height:'+hs+'px" title="באתר '+n(s)+'"></i>':"")+(ha?'<i class="'+(hs?"a":"one a")+'" style="height:'+ha+'px" title="באפליקציה '+n(a)+'"></i>':"")+(!ha&&!hs?'<i class="one" style="height:2px;background:var(--prev)"></i>':"")+(c.g?'<i class="g" style="bottom:'+(c.g/mx*H)+'px" title="היעד '+n(c.g)+'"></i>':"")+'<span class="l">'+esc(c.l)+"</span></div>"}).join("")+'</div><div class="ax"></div>'}
// day by day bars, 28 days, as a small svg
function spark(vals,labels,fmt){if(!vals.length)return "";const v=vals.map(x=>x==null||!isFinite(x)?0:x),mx=Math.max(1e-9,...v),k=v.length,sw=280/k,bw=Math.max(2,sw*.7);if(!k)return "";
 return '<svg class="spark" viewBox="0 0 280 50" preserveAspectRatio="none" direction="ltr" style="direction:ltr" role="img" aria-label="'+esc(labels.map((l,i)=>l+": "+(fmt||n)(vals[i])).join(", "))+'">'+v.map((x,i)=>{if(!x)return "";const h=Math.max(2,x/mx*46);return '<rect x="'+(i*sw+(sw-bw)/2)+'" y="'+(48-h)+'" width="'+bw+'" height="'+h+'" rx="1.5"><title>'+esc(labels[i])+": "+(fmt||n)(vals[i])+"</title></rect>"}).join("")+'</svg><div class="axis"><span>'+esc(labels[0])+"</span><span>"+esc(labels[k-1])+"</span></div>"+(NEW&&k>7?'<p class="k-gn">הכי הרבה: '+(fmt||n)(mx)+" ("+esc(labels[v.indexOf(mx)])+"). ביום האחרון, "+esc(labels[k-1])+": "+(fmt||n)(v[k-1])+".</p>":"")}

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
 inst:{name:"מתקינים",key:"installs",ser:"first_open",ids:["installedNow","active28"]},
 ret:{name:"חוזרים למחרת",key:"d1",ids:["save1","saves","return7","saveDoor","alerts","retWin"],u:"מהמשתמשים החדשים"},
 share:{name:"משתפים",key:"shares",ser:"share",per:"car_lookup",ids:["shareOpen"],gu:" ל-100 בדיקות",u:"ל-100 בדיקות"},
 health:{name:"השירות",key:"health",ids:["slow","crashes","rating","store","bots","alerts24","auto"]},
 money:{name:"הדרך ל-31.3",key:"leads",ids:["subs"]}},
 ROUTE=["visit","check","inst","ret","share"],
 SRCN={app:["באפליקציה","מהאפליקציה"],facebook:["מפייסבוק","מפייסבוק"],ai:["מעוזרי AI כמו ChatGPT","מעוזרי AI"],direct:["ישירות לאתר","מכניסות ישירות לאתר"],google:["מגוגל","מגוגל"],whatsapp:["מוואטסאפ","מוואטסאפ"],site:["מדפים אחרים שלנו","מדפים אחרים שלנו"],share:["מקישורים ששותפו","מקישורים ששותפו"],search:["ממנועי חיפוש אחרים","ממנועי חיפוש אחרים"],instagram:["מאינסטגרם","מאינסטגרם"],tiktok:["מטיקטוק","מטיקטוק"],youtube:["מיוטיוב","מיוטיוב"],linkedin:["מלינקדאין","מלינקדאין"],qr:["מקוד QR","מקוד QR"],newsletter:["מהמיילים שלנו","מהמיילים שלנו"],press:["מכתבות","מכתבות"],embed:["מתיבת הבדיקה באתרים אחרים","מתיבת הבדיקה באתרים אחרים"],dealer:["מסוחרים","מסוחרים"],other:["מאתרים אחרים","מאתרים אחרים"]},
 G2={marketing:"check",seo:"visit",release:"ret",data:"health",ops:"health",strategy:"money",growth:"check",product:"ret",business:"money"},
 GOPEN=new Set();
const sIds=(C,g)=>QS[g].ids;
const stOf=id=>Object.keys(QS).find(g=>QS[g].key===id||QS[g].ids.indexOf(id)>=0)||null;
function ctx(d0){
VBRK=/^\d{4}-\d\d-\d\d$/.test(d0.visitsFrom||"")?d0.visitsFrom:"";
// a copy pulled before midnight (a page left open, or an old copy served while a source is down) holds yesterday's «today»: its live parts are dropped
const d=d0.day&&d0.day!==today()?Object.assign({},d0,{rtToday:null,rtYday:null,events:null,hourly:null,mins:null,visitsToday:null,visitsYesterday:null,daily:d0.daily?Object.assign({},d0.daily,{events:null}):null}):d0;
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
const RL=C.RL=d.release&&d.release.ok?d.release:null,RLs=RL&&RL.list||[],onAir=RLs.find(x=>x.state==="published")||null,top=C.top=onAir||RLs[0]||null,nxt=C.nxt=onAir&&RLs[0]!==onAir?RLs[0]:null,nw=nxt||top;   // on air, and the next version on its way
const PS=C.PS=d.stats&&d.stats.ok&&d.stats.cur?d.stats:null;
const RU={draft:"עדכון בטיוטה",not_sent_for_review:"עדכון שעוד לא נשלח לבדיקה",in_review:"עדכון בבדיקה",approved_not_published:"עדכון שאושר ומחכה שתפרסם",not_approved:"עדכון שנדחה בבדיקה"};
C.GP=d.play==="gone"?{s:"bad",gone:1,txt:"הדף בחנות לא נפתח. ייתכן שהאפליקציה הוסרה"}:d.play==="live"?{s:nw&&nw.state==="not_approved"?"bad":"ok",txt:"באוויר בחנות"+(nw&&RU[nw.state]?" · "+RU[nw.state]:"")}:top?{s:(RS[top.state]||[0,"wait"])[1],txt:(RS[top.state]||[top.state?"מצב "+esc(top.state):"מצב לא ידוע"])[0]}:{s:"wait",txt:"דף החנות לא נבדק עכשיו"};
C.live=d.play==="live";
// installed now: Play's devices on the last day its reports reached, plus first opens minus removals in Analytics since (as the old page)
{const LF=d.daily&&d.daily.life,td0=C.td,rf=(d.events||[]).find(e=>e[0]==="first_open"),rtf=d.rtToday?d.rtToday.first_open:rf?rf[1]:0,pa=PS&&PS.active!=null?PS.activeDay:"";
 let inst=null,instHow="",instMin=false;
 if(LF){const yd0=C.yd,rty=d.rtYday?d.rtYday.first_open||0:0;let fo=LF[td0]?0:rtf,rm=0;instMin=rtf>(LF[td0]?LF[td0][0]:0);if(yd0>pa&&!LF[yd0])fo+=rty;for(const k in LF){const v=LF[k];if(k>pa){fo+=k===td0?Math.max(v[0],rtf):k===yd0?Math.max(v[0],rty):v[0];rm+=v[1]}}
  if(pa){inst=PS.active+fo-rm;instHow=n(PS.active)+" מכשירים לפי Google Play ב-"+dm(pa)+", ועוד "+n(fo)+" התקנות חדשות פחות "+n(rm)+" הסרות מאז, לפי גוגל אנליטיקס"+(instMin?". ההתקנות של היום נספרות בינתיים בזמן אמת, כל 10 דקות, עד שגוגל אנליטיקס יעבד את היום":"")}}
 else if(pa){inst=PS.active;instHow="לפי Google Play ב-"+dm(pa)}
 if(!pa)instHow="מספר המכשירים מ-Google Play לא הגיע עכשיו";   // no guess from Analytics alone: it counts about a sixth fewer (25.12.2026), and right after a release it stood here for a few minutes
 const tdv=LF&&LF[td0]?LF[td0][0]:null;C.inst=inst;C.instHow=instHow;C.instMin=instMin;C.instToday=tdv!=null?Math.max(tdv,rtf):d.rtToday||d.events?rtf:null;C.instTodayMin=C.instToday!=null&&(tdv==null||rtf>tdv)}
// today so far and the last 30 minutes (Analytics' day lags hours; realtime counts only while this screen is open: a minimum)
{const Ed=d.daily&&d.daily.events,T=C.T=Ed&&Ed.today||{},Y=C.Y=Ed&&Ed.yesterday||{},rt=d.events||[],g=C.rt=k=>d.events?(rt.find(e=>e[0]===k)||[0,0])[1]:null;C.Ed=!!Ed;
 C.sofar=k=>{const t=Ed&&T[k]?T[k][0]:Ed?0:null,r=d.rtToday&&d.rtToday[k]!=null?d.rtToday[k]:d.events?g(k):0;return t==null?(d.rtToday||d.events?r:null):Math.max(t,r)};
 // yesterday as a whole: the larger of Google's count and the live one while Google is still working on it; from the hour the week holds yesterday too
 // (noon), Google's alone, so the screens of today and of the week say one number for one day (27.12.2026: they were one apart)
 C.yfull=k=>Ed?Math.max(Y[k]?Y[k][0]:0,C.end!==C.yd&&d.rtYday&&d.rtYday[k]||0):null;
 C.ck=C.sofar("car_lookup")}
// marks: done tasks and answered decisions, with what was pressed on this screen before the server's copy caught up
C.done=Object.assign({},d.calDone||{});for(const k in calLocal){if(calLocal[k])C.done[k]=calLocal[k];else delete C.done[k]}
C.acts=Object.assign({},d.acts||{});for(const k in actLocal){if(actLocal[k])C.acts[k]=actLocal[k];else delete C.acts[k]}
C.R={};C.att=[];C.M={};
return C}
const calLocal={},actLocal={},PERR=new Set(),JUST=new Set();   // PERR: presses that were not saved; JUST: answered on this screen
// a metric's result for the answer, computed once
function M(C,id){if(C.R[id])return C.R[id];const m=REG[id];if(!m)return null;let r;try{r=m.calc(C)||{}}catch(e){r={s:"nodata",big:"-",lines:["החישוב נכשל: "+esc(e&&e.message||e)]}}
 r.id=id;r.name=m.name;r.m=m;if(!r.s)r.s="ref";if(r.big==null)r.big="-";if(!r.lines)r.lines=[];r.lines=r.lines.filter(Boolean);for(const k of ["m28","today"])if(r[k]&&r[k].lines)r[k].lines=r[k].lines.filter(Boolean);C.R[id]=r;C.M[id]=r.s;
 if(r.att&&RANK[r.s]!=null)C.att.push({key:id,s:r.s,prio:r.att.prio,ratio:r.att.ratio==null?1:r.att.ratio,text:r.att.text,short:r.att.short,w:r.att.w});return r}

// the registry: every number on the screen is one of these, with its definition, how it is computed, its source, its owner and its status rule.
// calc(C) returns {s, w, big, unit, dl, gl, gp, gn, lines, win, foot, chart, att, m28, today, drill}
const REG={};
REG.checks={name:"בדיקות רכב בשבוע",dept:null,def:"כמה בדיקות רכב נעשו באפליקציה ובאתר יחד ב-7 ימים מלאים. זה המדד הראשי של לוחית.",how:"גוגל אנליטיקס סופר כל בדיקה, באפליקציה ובאתר. היום לא נספר, ואתמול נכנס לחשבון ב-12:00, כשגוגל מסיים לספור אותו. גם רכב שנפתח מקישור, מהתראה או מהרשימה השמורה נספר כבדיקה; רענון של אותו רכב לא. «בודק» הוא מכשיר אחד באפליקציה, או כניסה אחת לאתר. האתר נספר מ-15.10. זה המספר היחיד עם יעד שבועי, כי לפיו מחליטים ב-31.3: היעד עולה בכל שבוע, מהרמה שלנו בתחילת החודש אל המספר שממשיכים איתו, ומחושב מחדש בתחילת כל חודש.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,E2=C.E2,end=C.end,cal=C.cal,W=C.W,ge=C.ge,wsum=C.wsum,week=C.week,CB=C.CB;const L=ev?ge(E0,"car_lookup"):null,Lp=ev?ge(E1,"car_lookup"):null,G=end?C.nsGoal(end):null,tg=G?G[1]:null,ov=!tg&&!!((lgItem(C,"checks")||{}).road||{}).over;let s;
  const BS=W&&W.bySource,La=BS&&BS[0].app?BS[0].app[1]:null,Lpa=BS&&BS[1].app?BS[1].app[1]:null,app1=C.mix&&La!=null&&Lpa!=null;
  if(!ev)s="nodata";else if(cal)s="cal";else if(ov)s="ref";else{s=band(L,G,false,true);if(s==="bad"&&tg&&poh(L,(lgItem(C,"checks")||{}).disp)>=tg)s="warn";if(s==="ok"&&(app1?Lpa>=30&&La<.8*Lpa:Lp>=30&&L<.8*Lp))s="warn"}
  const site=wsum("site_lookup",end),wk=week(end),app=site!=null&&wk!=null?Math.max(0,wk-site):null,SV=W&&W.savers;
  const l1=!ev?"גוגל אנליטיקס לא ענה":tg?n(L/tg*100)+"% מהיעד ("+n(tg)+", טווח "+n(G[0])+" עד "+n(G[2])+")":ov?"היעד השבועי הסתיים בשבוע "+gwT(C.LG):"שבוע הבסיס הוא "+rng([addD(CB.end,-6),CB.end])+", ולפיו ייקבע היעד";
  const dl=!C.mix?delta(L,Lp):app1?"באפליקציה: "+delta(La,Lpa)+". את האתר עוד אי אפשר להשוות, הוא נספר מ-"+dm(SITE_FROM):"";
  const chart=C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:week(e),s:Math.min(wsum("site_lookup",e)||0,week(e)||0),g:C.nsTarget(e)}))):"";
  const s28=C.SR?wsum("site_lookup",end,28):null,a28=ge(E2,"car_lookup");
  const by=BS?Object.keys(BS[0]).filter(k=>(BS[0][k]||[0,0])[1]||(BS[1][k]||[0,0])[1]).sort((a,b)=>(a==="app"?-1:b==="app"?1:0)||((BS[0][b]||[0,0])[1]-(BS[0][a]||[0,0])[1])):[],tc=by.reduce((a,k)=>a+(BS[0][k]||[0,0])[1],0),pSite=W&&W.W&&addD(W.W[0],-7)>=SITE_FROM,seen=W&&W.srcSeen||[true,true];
  const pv=k=>k==="app"?(BS[1][k]||[0,0])[1]:!pSite||(k!=="unknown"&&!seen[1])?null:(BS[1][k]||[0,0])[1];
  // the cause line under the verdict: the source whose checks moved most from the week before
  let CAU="";if(BS){let bk=null,bd=0;by.forEach(k=>{const p=pv(k);if(p==null)return;const x=(BS[0][k]||[0,0])[1]-p;if(Math.abs(x)>Math.abs(bd)){bd=x;bk=k}});if(bk&&Math.abs(bd)>=10)CAU=(bk==="app"?"באפליקציה":"באתר, "+(SL[bk]||bk))+": "+(bd>0?n(bd)+" בדיקות יותר":n(-bd)+" בדיקות פחות")+" ("+n((BS[0][bk]||[0,0])[1])+" מול "+n(pv(bk))+")"}
  const RI=lgItem(C,"checks"),road=RI&&RI.road&&C.LG.gate?Object.assign({dt:dm(C.LG.gate)},RI.road):null;
  return {s,v:L,L,Lp,tg,road,tt:tg?"היעד "+n(tg):"",cause:CAU,big:n(L),dl,gl:tg?n(L/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?L/tg:0,gn:!tg&&ev&&!ov?"היעד השבועי ייקבע לפי שבוע הבסיס, "+rng([addD(CB.end,-6),CB.end]):"",
   lines:[l1,app!=null?"באפליקציה <b>"+n(app)+"</b>"+(SV&&SV.car_lookup?" (מ-"+n(SV.car_lookup)+" מכשירים)":"")+", באתר <b>"+n(site)+"</b>":""],win:rng(W&&W.W),foot:"אפליקציה ואתר",chart,
   att:{prio:1,ratio:tg?L/tg:1,text:"בדיקות רכב: "+n(L)+(tg?", היעד "+n(tg):""),short:s==="nodata"?"חסר נתון מגוגל אנליטיקס":"הבדיקות מתחת ליעד"},
   m28:ev?{big:n(a28),lines:[n1(a28/28)+" ביום בממוצע",s28!=null?"באפליקציה "+n(Math.max(0,(wsum("car_lookup",end,28)||0)-s28))+", באתר "+n(s28):""],win:rng(W.M)}:null,
   today:tnow(C,"car_lookup")!=null?{big:n(tnow(C,"car_lookup")),lines:["אתמול, יום שלם: <b>"+n(C.yfull("car_lookup"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("car_lookup"))+"</b>","גוגל אנליטיקס מוסר את היום באיחור של כמה שעות; עד אז הספירה בזמן אמת, כל 10 דקות. "+LATE]}:null,
   drill:[BS?{h:"בדיקות לפי מקור ("+rng(W.W)+")",html:tbl(["מקור","בדיקות","חלק","שבוע קודם"],by.map(k=>{const a=BS[0][k]||[0,0];return [k==="app"?"באפליקציה":"באתר: "+esc(SL[k]||k),n(a[1]),tc?Math.round(a[1]*100/tc)+"%":"-",n(pv(k))]}).concat([["<b>סך הכול</b>","<b>"+n(tc)+"</b>","",n(pSite?by.reduce((a,k)=>a+(BS[1][k]||[0,0])[1],0):null)]]))+note("באפליקציה אין מקור לכל פתיחה, ולכן היא שורה אחת. האתר מוסר מקור מ-20.10.")}:null,
    C.SR&&C.SR.car_lookup&&end?{h:"יום אחרי יום, 28 ימים",html:spark(C.D28.map(x=>C.SR.car_lookup[x]||0),C.D28.map(dm))}:null]}}};
REG.installs={name:"התקנות חדשות בשבוע",dept:"marketing",def:"כמה מכשירים בישראל פתחו את האפליקציה בפעם הראשונה בשבוע (התקנה חדשה).",how:"גוגל אנליטיקס, משתמשים חדשים בישראל, 7 ימים מלאים. עדכון גרסה לא נספר; התקנה מחדש כן. בלי יעד שבועי: ההתקנות אינן תנאי ב-31.3, ושבוע של כמה עשרות התקנות זז גם בלי סיבה. Google Play סופר אחרת: כל התקנה לפי מכשיר, גם אם האפליקציה עוד לא נפתחה, ובגרף «סך ההתקנות» גם מחו״ל ובלי להוריד הסרות.",src:"גוגל אנליטיקס, Google Play",owner:"שיווק",
 calc(C){const W=C.W,A=W&&W.app,a=A?A[0].newUsers:null,ap=A?A[1].newUsers:null,end=C.end,cal=C.cal,GI=C.RI==null?null:tgoal(C,"installs_week",end,C.RI),tg=!cal&&GI?GI[1]:null,GP=C.GP,PS=C.PS;let s;
  if(a==null)s="nodata";else if(cal)s="cal";else s=GI?band(a,GI,false,true):"ref";
  const AS=W&&W.appSrc,fam=fbFam,camp=AS&&AS[0].camp?Object.entries(AS[0].camp).reduce((m,e)=>{const k=fam(e[0]);m[k]=(m[k]||0)+e[1];return m},{}):null;
  const nm2=linkNm;
  return {s,v:a,tg,tt:tg?"היעד "+n(tg):"",big:n(a),dl:delta(a,ap),gl:tg?n(a/tg*100)+"% מהיעד השבועי ("+n(tg)+")":"",gp:tg?a/tg:0,gn:GP.s!=="ok"||GP.txt.indexOf("·")>=0?"Google Play: "+GP.txt:"",
   lines:[tg?"היעד "+n(tg)+" (טווח "+n(GI[0])+" עד "+n(GI[2])+")":"",C.instToday!=null?"היום עד עכשיו: <b>"+(C.instTodayMin&&C.instToday>0?"לפחות ":"")+n(C.instToday)+"</b> (לא נכלל בשבוע)":"",C.inst!=null?"מותקנת עכשיו: <b>"+(C.instMin?"לפחות ":"בערך ")+n(C.inst)+"</b> מכשירים בישראל":"",PS&&PS.cur.dev!=null?"ב-Google Play, "+rng(PS.W)+": <b>"+n(PS.cur.dev)+"</b> התקנות"+(PS.cum!=null?", <b>"+n(PS.cum)+"</b> מאז "+dm(PS.cumFrom):""):""],win:rng(W&&W.W),foot:"פתיחה ראשונה של האפליקציה בישראל",
   chart:C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:C.wsum("first_open",e)}))):"",
   att:{prio:5,ratio:tg?a/tg:1,text:"התקנות חדשות: "+n(a)+(tg?", היעד "+n(tg):""),short:s==="nodata"?"חסר נתון על התקנות":"מעט התקנות"},
   m28:A?{big:n(A[2].newUsers),lines:[n1(A[2].newUsers/28)+" ביום בממוצע",'משתמשים בחו"ל, לא נספרים: '+n(A[2].abroadNew)],win:rng(W.M)}:null,
   today:C.instToday!=null?{big:(C.instTodayMin&&C.instToday>0?"לפחות ":"")+n(C.instToday),lines:["אתמול, יום שלם: <b>"+n(C.yfull("first_open"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("first_open"))+"</b>"]}:null,
   drill:[AS?{h:"מאיפה הגיעו ההתקנות ("+rng(W.W)+")",html:'<ul class="kv">'+kv("מצאו את האפליקציה בחנות",n(AS[0].store)+pvw(AS[1].store),"חיפוש ודפדוף ב-Google Play")+kv("לחצו על קישור שלנו",n(campN(AS[0]))+pvw(campN(AS[1])),"פוסטים, קבוצות, ביו ומגזין; הפירוט בטבלה")
     +(AS[0].siteOnly!=null?kv("לחצו על כפתור ההתקנה באתר",n(AS[0].siteOnly)+pvw(AS[1].siteOnly),"בכניסה שלא באה מקישור שלנו")+kv("החנות לא מסרה מאיפה",n(AS[0].none)+pvw(AS[1].none),"")+(othN(AS[0])||othN(AS[1])?kv("דרך אחרת",n(othN(AS[0]))+pvw(othN(AS[1])),"קישור בלי נושא, או רכב ששותף"):""):"")
     +kv("<b>כל ההתקנות בישראל</b>",n(AS[0].all)+pvw(AS[1].all))+"</ul>"+(camp&&Object.keys(camp).length?tbl(["קישור","התקינו"],(L=>{const g=L.filter(e=>isFbg(e[0])),o=L.filter(e=>!isFbg(e[0]));return (g.length>1?[["<b>קבוצות פייסבוק, סך הכול</b>","<b>"+n(g.reduce((x,e)=>x+e[1],0))+"</b>"]].concat(g.map(e=>['<span class="sub">'+(/\|fb_groups$/.test(e[0])?"פוסטים אחרים בקבוצות":nm2(e[0]))+"</span>",n(e[1])])):g.map(e=>[nm2(e[0]),n(e[1])])).concat(o.map(e=>[nm2(e[0]),n(e[1])]))})(Object.entries(camp).filter(e=>e[1]).sort((a,b)=>b[1]-a[1]))):"")}:null,
    PS?{h:"לפי Google Play: המספרים המדויקים, עד "+dm(PS.last),html:'<ul class="kv">'+(PS.active!=null?kv("מכשירים בישראל שהאפליקציה מותקנת בהם, ב-"+dm(PS.activeDay),n(PS.active)):"")+kv("הורדות לפי Google Play, "+rng(PS.W),n(PS.cur.users)+' <small class="flat">(שבוע קודם '+n(PS.prev.users)+")</small>","בישראל, לפי חשבון גוגל")+(PS.cur.dev!=null?kv("הורדות לפי מכשיר, "+rng(PS.W),n(PS.cur.dev)+' <small class="flat">(שבוע קודם '+n(PS.prev.dev)+")</small>","בכל המדינות, כמו בגרפים של Play Console"):"")+(PS.cum!=null?kv("סך ההתקנות מאז "+dm(PS.cumFrom),n(PS.cum),"המספר בגרף «סך ההתקנות» ב-Play Console: לפי מכשיר, בכל המדינות, ולא יורד בהסרה"):"")+kv("הסרות, "+rng(PS.W),n(PS.cur.uninstalls)+' <small class="flat">(שבוע קודם '+n(PS.prev.uninstalls)+")</small>")+(PS.store&&PS.cur.vdays===7?kv("ביקרו בדף האפליקציה בחנות",n(PS.cur.visitors)+(PS.prev.vdays===7?pvw(PS.prev.visitors):""),"בישראל, רק כשהדוח של Google Play מכסה את כל השבוע"):"")+"</ul>"+note("Google Play סופר כל מי שהתקין, גם אם עוד לא פתח, ומוסר את המספרים באיחור של כמה ימים. הכרטיס סופר רק פתיחה ראשונה בישראל, ולכן הוא נמוך יותר.")}:null]}}};
REG.shares={name:"שיתופים לכל 100 בדיקות",dept:"marketing",def:"כמה שיתופים (דוח רכב או השוואה) היו על כל 100 בדיקות. אם אנשים מעבירים הלאה, לוחית צומחת בלי פרסום.",how:"גוגל אנליטיקס: מספר השיתופים חלקי מספר הבדיקות, כפול 100. נספר על השבוע כשיש בו 100 בדיקות, אחרת על 28 ימים. שיתוף נספר כשנפתח תפריט השיתוף של הטלפון; אם ההודעה נשלחה בסוף, הטלפון לא מוסר. בלי יעד: בשבוע יש שיתופים בודדים, ולכן המספר קופץ מעצמו.",src:"גוגל אנליטיקס",owner:"שיווק",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,E2=C.E2,W=C.W,ge=C.ge,cal=C.cal,GS=tgoal(C,"share_per_100",C.end||C.td),Lw=ge(E0,"car_lookup"),Sw=ge(E0,"share"),Lm=ge(E2,"car_lookup"),Sm=ge(E2,"share"),sh=W&&W.shared;let rate=null,win="",s;
  if(!ev)s="nodata";else{if(Lw>=100){rate=Sw/Lw*100;win=rng(W.W)}else if(Lm>=100){rate=Sm/Lm*100;win=rng(W.M)+" (28 ימים, עד שיש 100 בדיקות בשבוע)"}
   if(rate==null)s="early";else if(cal)s="cal";else s=GS?band(rate,GS,false,false):"ref"}
  const arr=sh?sh[0].web+sh[0].app:null,arrp=sh?sh[1].web+sh[1].app:null,Lp1=ge(E1,"car_lookup"),rp=Lp1>=100?ge(E1,"share")/Lp1*100:null;
  const rw=C.ENDS.map(e=>{const l=C.wsum("car_lookup",e),x=C.wsum("share",e);return l>=30&&x!=null?x/l*100:null});
  return {s,v:rate,tt:GS?"היעד "+n1(GS[1])+" · תלוי בשינוי במוצר":"",big:!ev?"-":rate!=null?(rate>=10?n(rate):n1(rate)):n(Sw),unit:!ev||rate!=null?"":"שיתופים",dl:delta1(rate,rp),gl:rate!=null&&!cal&&GS?n(rate/GS[1]*100)+"% מהיעד ("+n1(GS[1])+")":"",gp:rate!=null&&GS?rate/GS[1]:0,gn:rate==null&&ev?"עוד מעט מדי בדיקות כדי לחשב: "+n(Sw)+" שיתופים מתוך "+n(Lw)+" בדיקות":rate!=null&&cal&&GS?"היעד "+n1(GS[1])+" לכל 100 בדיקות":"",
   lines:[!ev?"גוגל אנליטיקס לא ענה":rate!=null?gtxt(GS):"",ev?"השבוע: <b>"+n(Sw)+"</b> שיתופים על "+n(Lw)+" בדיקות":"",sh?"נכנסו מקישור ששותף: <b>"+n(arr)+"</b>"+(arrp!=null?" (שבוע קודם "+n(arrp)+")":""):"",sh&&sh[0].inst?"התקינו את האפליקציה מקישור ששותף: <b>"+n(sh[0].inst)+"</b>":""],win:win||rng(W&&W.W),foot:"אפליקציה ואתר",
   chart:C.ENDS.length?bars(C.ENDS.map((e,i)=>({l:dm(e),v:rw[i]})),{fmt:n1}):"",
   att:{prio:4,ratio:rate!=null&&GS?rate/GS[1]:1,text:"שיתופים: "+n1(rate)+" לכל 100 בדיקות"+(GS?", היעד "+n1(GS[1]):""),short:s==="nodata"?"חסר נתון על שיתופים":"מעט שיתופים"},
   m28:ev?{big:Lm>=100?n1(Sm/Lm*100):n(Sm),unit:Lm>=100?"":"שיתופים",lines:[n(Sm)+" שיתופים על "+n(Lm)+" בדיקות"],win:rng(W.M)}:null,
   today:C.Ed?{big:n(tnow(C,"share")),unit:"שיתופים",lines:["על "+n(tnow(C,"car_lookup"))+" בדיקות היום עד עכשיו"]}:null,
   drill:[sh?{h:"קישורים ששותפו והביאו אנשים, לפי סוג",html:'<ul class="kv">'+(Object.entries(sh[0].by||{}).map(e=>kv(VIA[e[0]]||esc(e[0]),n(e[1]))).join("")||kv("עדיין אין כניסות מקישור ששותף",""))+"</ul>"+(sh[0].web+sh[0].app>Object.values(sh[0].by||{}).reduce((a,b)=>a+b,0)?note("ועוד "+n(sh[0].web+sh[0].app-Object.values(sh[0].by||{}).reduce((a,b)=>a+b,0))+" כניסות מקישור לרכב בלי סימון של הסוג."):"")+(sh[0].bar?note("ועוד "+n(sh[0].bar)+' פתיחות מהבר "פתחו באפליקציה" או מהעתקת הקישור בדף שכבר היה פתוח: אותו ביקור, לא נספרות כהגעה מקישור.'):"")}:null]}}};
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
    {h:"חיפושים במקומות 8 עד 20, קרוב לעמוד הראשון",html:tbl(["חיפוש","הופענו","מקום ממוצע"],qs.filter(r=>r[4]>=8&&r[4]<=20&&r[2]>=3).sort((a,b)=>b[2]-a[2]).slice(0,8).map(r=>[esc(r[0]),n(r[2]),n(r[4])]))},
    {h:"הדפים שגוגל הציג (28 ימים)",html:tbl(["דף","נכנסו","הופענו"],(S&&S.pages||[]).slice(0,8).map(r=>[PG(r[0]),n(r[1]),n(r[2])]))+note("נכנסו: לחצו על התוצאה ונכנסו לאתר. הופענו: כמה פעמים הופענו בתוצאות. מקום ממוצע: 1 עד 10 הם העמוד הראשון.")}]}}};
REG.impressions={name:"הופעות בגוגל",dept:"seo",def:"כמה פעמים דף של לוחית הופיע בתוצאות החיפוש של גוגל בשבוע, גם בלי לחיצה.",how:"Search Console, הופעות בתוצאות החיפוש, אותו חלון כמו הכניסות מגוגל.",src:"Search Console",owner:"SEO",
 calc(C){const S=C.d.seo,c=S&&S.cur,a=c?Math.round(c.imps):null,ap=S&&S.prev?Math.round(S.prev.imps):null,gd=S&&S.days?S.days:[],i28=gd.slice(-28).reduce((x,r)=>x+r[2],0);
  return {s:c?"ref":"nodata",v:a,big:n(a),dl:delta(a,ap),lines:[c?"מקום ממוצע בתוצאות: <b>"+n1(c.pos)+"</b>"+(S.prev?" (שבוע קודם "+n1(S.prev.pos)+")":""):"Search Console לא ענה",c?"שיעור הלחיצה: "+n1(c.ctr*100)+"%":""],win:S&&S.range?rng(S.range):"",foot:"גוגל מוסר באיחור של 3 ימים",
   m28:gd.length?{big:n(i28),lines:[n1(i28/28)+" ביום בממוצע"],win:dm(gd[Math.max(0,gd.length-28)][0])+" עד "+dm(gd[gd.length-1][0])}:null,today:null,
   drill:[gd.length?{h:"הופעות לפי יום, 28 ימים",html:spark(gd.slice(-28).map(x=>x[2]),gd.slice(-28).map(x=>dm(x[0])))}:null]}}};
REG.pages={name:"דפים בגוגל",dept:"seo",def:"כמה מדפי האתר נמצאים באינדקס של גוגל ויכולים להופיע בתוצאות. יותר דפים בגוגל מביאים עם הזמן יותר כניסות בלי פרסום.",how:"בדיקת האינדוקס היומית של Search Console (צילום נתוני SEO). בלי יעד: המספר נקבע במה שמתפרסם ובקצב שבו גוגל מכניס דפים.",src:"Search Console",owner:"SEO",
 calc(C){const X=C.d.metrics&&C.d.metrics.index,ps=!X||X.indexed==null||Date.now()-Date.parse(X.at)>48*3600e3?"nodata":"ref";
  const S=C.d.seo;
  return {s:ps,v:X?X.indexed:null,big:X?n(X.indexed):"-",unit:X?"מתוך "+n(X.total||X.inspected):"",gl:"",gp:0,
   lines:[X?"גוגל ראה ועוד לא הכניס לתוצאות: <b>"+n(X.crawledNotIndexed)+"</b>":"אין עדיין צילום של האינדוקס",X?"נבדק "+hm(X.at):""],win:"היום",foot:"רמה, לא זרם: המספר נמדד להיום",
   att:{prio:3,ratio:1,text:"דפים שמופיעים בגוגל: "+(X?n(X.indexed):"-"),short:ps==="nodata"?"חסר נתון על הדפים בגוגל":""},
   drill:[S&&S.sitemaps&&S.sitemaps.length?{h:"מפת האתר",html:'<ul class="kv">'+S.sitemaps.map(r=>kv('<bdi dir="ltr">'+esc(r.path.replace(/^https?:\/\/[^/]+/,""))+"</bdi>",n(r.submitted)+" דפים"+(r.errors?", "+n(r.errors)+" שגיאות":"")+(r.warnings?", "+n(r.warnings)+" אזהרות":""),r.last?"נקראה "+hm(r.last):"")).join("")+"</ul>"}:null]}}};
REG.googleChecks={name:"בדיקות באתר שהגיעו מחיפוש",dept:"seo",def:"בדיקות רכב באתר שנעשו בכניסה שהגיעה מגוגל או ממנוע חיפוש אחר.",how:"גוגל אנליטיקס: בדיקות באתר לפי מקור הכניסה, 7 ימים מלאים.",src:"גוגל אנליטיקס",owner:"SEO",
 calc(C){const B=C.W&&C.W.bySource,v=B?((B[0].google||[0,0])[1]+(B[0].search||[0,0])[1]):null,p=B?((B[1].google||[0,0])[1]+(B[1].search||[0,0])[1]):null,vis=B?((B[0].google||[0,0])[0]+(B[0].search||[0,0])[0]):null;
  return {s:B?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[B?"מתוך <b>"+n(vis)+"</b> כניסות מחיפוש":"גוגל אנליטיקס לא ענה על המקורות"],win:rng(C.W&&C.W.W),foot:"האתר מוסר מקור מ-20.10"}}};
REG.visits={name:"כניסות לאתר בשבוע",dept:"marketing",def:"כמה פעמים נכנסו לעמוד הראשי של האתר בשבוע, זה שבו בודקים רכב. מי שרענן את הדף או חזר באותו ביקור נספר פעם אחת.",get how(){return "גוגל אנליטיקס, 7 ימים מלאים. נספר רק העמוד הראשי: מי שנכנס ישר לדף דגם, למדריך או למגזין נספר כאן רק אם עבר משם לעמוד הראשי. "+(VBRK?"מ-"+dm(VBRK)+" לא נספרות פתיחות":"לא נספרות פתיחות")+" של מערכות אוטומטיות. Cloudflare סופר ביקורים בכל דפי האתר, לפי מדגם."},src:"גוגל אנליטיקס, Cloudflare",owner:"שיווק",
 calc(C){const ev=C.ev,ge=C.ge,E0=C.E0,E1=C.E1,E2=C.E2,W=C.W,v=ev?ge(E0,"web_visit"):null,p=ev?ge(E1,"web_visit"):null,S7=W&&W.sources,tot=S7?S7.reduce((a,r)=>a+r[1],0):null;
  const SRC=h=>!h?"בלי אתר מפנה (הקלדה, וואטסאפ, הודעות)":/^gemini\.google\./.test(h)?"Gemini":/google\./.test(h)?"גוגל":/bing\.|duckduckgo|yahoo|ecosia|yandex/.test(h)?"מנועי חיפוש אחרים":/whatsapp|^wa\.me$/.test(h)?"וואטסאפ":/facebook|^fb\.|^l\.fb\./.test(h)?"פייסבוק":/instagram/.test(h)?"אינסטגרם":/tiktok/.test(h)?"טיקטוק":/youtube|^youtu\.be$/.test(h)?"יוטיוב":/^t\.co$|twitter|^x\.com$/.test(h)?"X (טוויטר)":/linkedin|^lnkd\.in$/.test(h)?"לינקדאין":/telegram|^t\.me$/.test(h)?"טלגרם":/luchit\.app/.test(h)?"מתוך האתר":h;
  const agg=(arr,f)=>{const m={};(arr||[]).forEach(r=>{const k=f(r[0]);m[k]=(m[k]||0)+r[1]});return Object.entries(m).sort((a,b)=>b[1]-a[1])};
  const BS=W&&W.bySource,tn=tnow(C,"web_visit"),ab=x=>x==null?"-":"כ-"+n(x<100?x:Math.round(x/10)*10),vk=BS?[...new Set(Object.keys(BS[0]).concat(Object.keys(BS[1]||{})))].filter(k=>k!=="app"&&((BS[0][k]||[0])[0]||(BS[1]&&BS[1][k]||[0])[0])).sort((a,b)=>(BS[0][b]||[0])[0]-(BS[0][a]||[0])[0]):[],vs=i=>vk.reduce((a,k)=>a+((BS[i]&&BS[i][k]||[0])[0]),0);
  return {s:ev?"ref":"nodata",v,big:n(v),dl:delta(v,p),lines:[ev?"":"גוגל אנליטיקס לא ענה",tot!=null?"לפי Cloudflare, כל דפי האתר: <b>"+ab(tot)+"</b> ביקורים ("+rng(W.CW)+")":"",tn!=null?"היום עד עכשיו: <b>"+n(tn)+"</b> כניסות":""],win:rng(W&&W.W),foot:"גוגל אנליטיקס",
   chart:C.ENDS.length&&C.SR&&C.SR.web_visit?bars(C.ENDS.map(e=>({l:dm(e),v:addD(e,-6)<SITE_FROM?null:C.wsum("web_visit",e)}))):"",
   m28:ev?{big:n(ge(E2,"web_visit")),lines:[n1(ge(E2,"web_visit")/28)+" ביום בממוצע"],win:rng(W.M)}:null,
   today:tn!=null?{big:n(tn),lines:["אתמול, יום שלם: <b>"+n(C.yfull("web_visit"))+"</b>","30 הדקות האחרונות: <b>"+n(C.rt("web_visit"))+"</b> נכנסו, "+n(C.rt("link_landing"))+" מהם מקישור",C.d.visitsToday!=null?"לפי Cloudflare, כל דפי האתר: "+ab(C.d.visitsToday)+" היום, "+ab(C.d.visitsYesterday)+" אתמול":""].filter(Boolean)}:null,
   drill:[vk.length?{h:"מאיפה הגיעו לאתר ("+rng(W.W)+")",html:tb5(["מקור","נכנסו","שבוע קודם"],vk.map(k=>[esc(SL[k]||k),n((BS[0][k]||[0])[0]),n((BS[1]&&BS[1][k]||[0])[0])]),["סך הכול",n(vs(0)),n(vs(1))])+note("לפי המקור שהדף מוסר. וואטסאפ לרוב לא מוסר מאיפה הגיעו, ולכן קישור רגיל שנשלח בו נספר כ«ישירות לאתר»; הקישור luchit.app/go/wa נספר בוודאות.")}:null,
    S7?{h:"כל דפי האתר, לפי האתר ששלח, מדגם של Cloudflare ("+rng(W.CW)+")",html:tbl(["מקור","ביקורים"],agg(S7,SRC).filter(r=>r[1]>0).map(r=>[esc(r[0]),ab(r[1])]))}:null,
    W&&W.pages&&W.pages.some(r=>r[2]>=500)?{h:"הדפים שהכי נצפו",html:tbl(["דף","צפיות, בערך"],W.pages.filter(r=>r[2]>=500).slice(0,8).map(r=>[PG(r[0]),n(r[2])]))+note("Cloudflare סופר צפייה אחת מתוך 100 ומכפיל, ולכן דף עם פחות מ-500 צפיות בשבוע לא מופיע כאן: המספר שלו היה מקרי.")}:null]}}};
REG.campChecks={name:"בדיקות מקישורים שלנו",dept:"marketing",def:"בדיקות רכב באתר שהגיעו מקישור מסומן שלנו (go/ עם נושא): פוסטים, קבוצות, ביו, מגזין.",how:"גוגל אנליטיקס: בדיקות באתר לפי הרשת והנושא של הקישור, 7 ימים מלאים. נושאים נמדדים מ-23.10. קבוצות פייסבוק מקובצות לשורה אחת, והפוסטים שבהן מתחתיה.",src:"גוגל אנליטיקס",owner:"שיווק",
 calc(C){const W=C.W,BC=W&&W.byCamp,fam=fbFam,mg=o=>{const r={};for(const k in o||{}){const m=fam(k),v=o[k];r[m]=[(r[m]||[0,0])[0]+v[0],(r[m]||[0,0])[1]+v[1]]}return r};
  const cv=BC?mg(BC[0]):null,cp=BC?mg(BC[1]):null,sum=o=>o?Object.values(o).reduce((a,v)=>a+v[1],0):null,v=sum(cv),p=sum(cp),vis=cv?Object.values(cv).reduce((a,x)=>a+x[0],0):null;
  const AS=W&&W.appSrc,AC=AS&&AS[0].camp?(()=>{const r={};for(const k in AS[0].camp){const m=fam(k);r[m]=(r[m]||0)+AS[0].camp[k]}return r})():null;
  const nm2=linkNm;
  const ks=cv?Object.keys(Object.assign({},cv,AC||{})).filter(k=>(cv[k]||[0,0])[1]||(cv[k]||[0,0])[0]||(AC&&AC[k])).sort((a,b)=>(cv[b]||[0,0])[1]-(cv[a]||[0,0])[1]||((AC&&AC[b])||0)-((AC&&AC[a])||0)):[],tg=ks.reduce((m,k)=>{const f=isFbg(k)?"facebook|fb_groups":k;m[f]=(m[f]||0)+(cv[k]||[0,0])[1];return m},{}),top=Object.keys(tg).sort((a,b)=>tg[b]-tg[a])[0];
  const SO=W&&W.social;
  return {s:BC?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[BC?"מ-<b>"+n(vis)+"</b> כניסות מקישורים מסומנים":"אין נתון מגוגל אנליטיקס",top&&tg[top]?"הכי הרבה: "+nm2(top)+" ("+n(tg[top])+")":""],win:rng(W&&W.W),foot:"קישורי go/ עם נושא",rows:ks.map(k=>({k,nm:nm2(k),vi:(cv[k]||[0,0])[0],ck:(cv[k]||[0,0])[1],ins:AC?AC[k]||0:null})),
   drill:[{h:"לפי קישור ונושא ("+rng(W&&W.W)+")",html:ks.length?tbl(["קישור","נכנסו לאתר","בדיקות רכב","התקינו"],ks.map(k=>[nm2(k),n((cv[k]||[0,0])[0]),n((cv[k]||[0,0])[1]),n(AC?AC[k]||0:null)]))+note("כל קישור luchit.app/go/ נספר לפי הרשת והנושא שלו. ברוב הפוסטים יש שני קישורים עם אותו נושא, אחד לאתר ואחד ישר לחנות, ולכן «התקינו» הוא לא חלק מ«נכנסו לאתר»."):note("עוד אין השבוע כניסות מקישור עם נושא.")},
    SO?{h:"מהאתר לעמודים שלנו ברשתות",html:tbl(["עמוד","לחיצות השבוע","שבוע קודם"],[...new Set(["facebook","instagram","tiktok",...Object.keys(SO[0]),...Object.keys(SO[1])])].map(k=>[esc(SL[k]||k),n(SO[0][k]||0),n(SO[1][k]||0)]))}:null]}}};
REG.organic={name:"צמיחה בלי דחיפה",dept:"marketing",def:"החלק של בדיקות האתר שהגיעו ממקורות שאינם הקישורים שלנו: גוגל, מנועי חיפוש, ישירות לאתר, דפים אחרים שלנו, קישורים ששותפו, עוזרי AI ואתרים אחרים.",how:"גוגל אנליטיקס, בדיקות באתר לפי מקור, 7 ימים מלאים. הכלל: לפחות 25% מהבדיקות, ועלייה של 20% בשבוע. נשפט מ-30 בדיקות. בדיקות באפליקציה לא נכללות, כי לפתיחה שלה אין מקור.",src:"גוגל אנליטיקס",owner:"שיווק, אסטרטגיה",
 calc(C){const W=C.W,ORG=["google","search","direct","site","share","ai","embed","other"],B=W&&W.bySource,seen=W&&W.srcSeen||[false,false],AS=W&&W.appSrc;
  const sc=(o,ks,i)=>ks.reduce((a,k)=>a+((o&&o[k]||[0,0])[i==null?1:i]),0),known=o=>Object.keys(o||{}).filter(k=>k!=="app"&&k!=="unknown"),d0=B?(B[0].direct||[0,0])[1]:0;
  const o0=B?sc(B[0],ORG):null,m0=B?sc(B[0],known(B[0])):null,o1=B&&seen[1]?sc(B[1],ORG):null,v0=B?sc(B[0],ORG,0):null,v1=B&&seen[1]?sc(B[1],ORG,0):null,sh=m0?o0/m0*100:null,gr=o1?(o0-o1)/o1*100:null,gv=v1?(v0-v1)/v1*100:null;let s,w,r;
  const DEC="ההכרעה של 23.12 הייתה «כן»: אנשים מגיעים גם בלי הפוסטים שלנו, ולכן עוברים להשקיע בשיתוף, בשמירה ובחזרה.";
  if(!B){s="nodata";r="גוגל אנליטיקס לא ענה על המקורות."}
  else if(!seen[0]||m0<30){s="early";r="מעט נתונים השבוע: "+n(m0)+" בדיקות באתר. צריך לפחות 30."}
  else if(sh<25){s="warn";w="מתחת ל-25%";r=DEC+" השבוע החלק ירד מתחת ל-25%, וכדאי לבדוק למה."}
  else if(gr!=null&&gr>=20){s="ok";w="עולה";r=DEC}
  else{s="ref";w="";r=DEC}
  return {s,w,v:sh,big:pc(sh),unit:"מבדיקות האתר",read:r,dl:gr!=null?"מול השבוע הקודם: "+chgN(gr)+" בבדיקות האלה"+(gv!=null?", "+chgN(gv)+" בכניסות":""):"",lines:[B?"אלה <b>"+n(o0)+"</b> בדיקות מתוך "+n(m0)+(o1!=null?", ובשבוע הקודם "+n(o1):""):"",r],win:rng(W&&W.W),foot:"הכלל: 25%, ועלייה של 20% בשבוע",
   drill:[B?{h:"המספרים",html:'<ul class="kv">'+kv("בדיקות שלא באו מהקישורים שלנו",n(o0)+pvw(o1),"גוגל, מנועי חיפוש, ישירות לאתר, דפים אחרים שלנו, קישורים ששותפו, עוזרי AI ואתרים אחרים")+kv("מתוכן, בלי «ישירות לאתר»",n(o0-d0)+pvw(o1!=null?o1-(B[1].direct||[0,0])[1]:null),"«ישירות» כולל גם קישור שלנו שנשלח בלי סימון, למשל בוואטסאפ")+kv("כניסות שלא באו מהקישורים שלנו",n(v0)+pvw(v1))+kv("החלק מהבדיקות באתר",pc(sh),"מתוך "+n(m0)+" בדיקות, ש-"+n(m0-d0)+" מהן עם מקור מזוהה · הכלל 25%")+(AS?kv("התקנות שמצאו את האפליקציה בחנות",n(AS[0].store)+pvw(AS[1].store),"מתוך "+n(AS[0].all)+" התקנות חדשות בישראל השבוע"):"")+"</ul>"}:null]}}};
REG.siteChecks={name:"בדיקות רכב באתר",dept:"data",def:"בדיקות רכב שנעשו באתר (לא באפליקציה) בשבוע, ומאיפה הגיעו.",how:"גוגל אנליטיקס, בדיקות באתר לפי יום ולפי מקור, 7 ימים מלאים. האתר נספר מ-15.10 ומוסר מקור מ-20.10.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const W=C.W,end=C.end,v=C.wsum("site_lookup",end),p=end?C.wsum("site_lookup",addD(end,-7)):null,wk=C.week(end),B=W&&W.bySource;
  const G=[["social","רשתות וקישורים שלנו",["facebook","instagram","tiktok","youtube","whatsapp","linkedin","newsletter","press","dealer","qr"]],["search","גוגל ומנועי חיפוש",["google","search"]],["direct","ישירות לאתר",["direct"]],["share","קישורים ששותפו",["share"]],["site","דפים אחרים שלנו",["site"]],["ai","עוזרי AI",["ai"]],["other","אתרים אחרים",["embed","other"]]];
  const SV=W&&W.savers,SP=W&&W.saversP,us=C.ev&&SV&&SV.car_lookup!=null?Math.max(0,C.ge(C.E0,"car_lookup",1)-SV.car_lookup):null,us1=C.ev&&SP&&SP.car_lookup!=null?Math.max(0,C.ge(C.E1,"car_lookup",1)-SP.car_lookup):null;   // the site has no lasting id, so its «user» is one opening of the site
  const c=B&&B[0],rows=c?G.map(x=>[x[1],x[2].reduce((a,k)=>a+((c[k]||[0,0])[1]),0)]):[],tot=rows.reduce((a,r)=>a+r[1],0),unk=c?(c.unknown||[0,0])[1]:0,top=rows.slice().sort((a,b)=>b[1]-a[1])[0];
  return {s:v!=null?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),lines:[v!=null&&wk?n(v/wk*100)+"% מכל הבדיקות השבוע"+(us!=null?", ב-<b>"+n(us)+"</b> כניסות שבהן נבדק רכב"+(us1!=null?" (שבוע קודם "+n(us1)+")":""):""):"",top&&tot?"הכי הרבה: "+top[0]+", "+n(top[1]/tot*100)+"%":""],win:rng(W&&W.W),foot:"האתר נספר מ-15.10",
   chart:C.ENDS.length&&C.SR&&C.SR.site_lookup?bars(C.ENDS.map(e=>({l:dm(e),v:addD(e,-6)<SITE_FROM?null:C.wsum("site_lookup",e)}))):"",
   m28:C.SR?{big:n(C.wsum("site_lookup",end,28)),lines:[],win:rng(W.M)}:null,today:C.Ed?{big:n(tnow(C,"car_lookup")),unit:"בדיקות באפליקציה ובאתר יחד",lines:["הפיצול לאתר ולאפליקציה נספר רק ליום שלם"]}:null,
   drill:[tot?{h:"לפי מקור ("+rng(W.W)+")",html:rows.slice().sort((a,b)=>(a[0]==="אתרים אחרים")-(b[0]==="אתרים אחרים")||b[1]-a[1]).filter(r=>r[1]).map(r=>'<div class="brk"><span>'+r[0]+'</span><div class="bb"><i style="width:'+(r[1]/tot*100)+'%;--c:var(--site)"></i></div><b>'+n(r[1])+"</b></div>").join("")+(unk?note("ועוד "+n(unk)+" בדיקות באתר בלי מקור: לפני 20.10, כשהמקור עוד לא נמדד."):"")+note("עוזרי AI: קישורים מתוך תשובות של ChatGPT, Perplexity, Copilot ודומיהם.")}:null]}}};
REG.checksApp={name:"בדיקות רכב באפליקציה",dept:"data",def:"בדיקות רכב שנעשו באפליקציה בשבוע, וכמה מכשירים עשו אותן.",how:"גוגל אנליטיקס: כל הבדיקות פחות הבדיקות באתר, ומספר המכשירים שבדקו. 7 ימים מלאים.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const W=C.W,end=C.end,wk=C.week(end),site=C.wsum("site_lookup",end),v=wk!=null&&site!=null?Math.max(0,wk-site):null,wp=end?C.week(addD(end,-7)):null,sp=end?C.wsum("site_lookup",addD(end,-7)):null,p=wp!=null&&sp!=null?Math.max(0,wp-sp):null,SV=W&&W.savers,SP=W&&W.saversP;
  return {s:v!=null?"ref":"nodata",v,big:n(v),unit:"בדיקות",dl:delta(v,p),m28:C.SR&&end&&C.wsum("car_lookup",end,28)!=null&&C.wsum("site_lookup",end,28)!=null?{big:n(Math.max(0,C.wsum("car_lookup",end,28)-C.wsum("site_lookup",end,28))),unit:"בדיקות",lines:[],win:rng(W.M)}:null,lines:[SV?"<b>"+n(SV.car_lookup)+"</b> מכשירים בדקו רכב"+(SP?" (שבוע קודם "+n(SP.car_lookup)+")":""):"",SV&&SV.car_lookup?n1(v/SV.car_lookup)+" בדיקות למכשיר בממוצע":""],win:rng(W&&W.W),foot:"גוגל אנליטיקס",
   chart:C.ENDS.length?bars(C.ENDS.map(e=>({l:dm(e),v:Math.max(0,(C.week(e)||0)-Math.min(C.wsum("site_lookup",e)||0,C.week(e)||0))}))):""}}};

REG.store={name:"Google Play",dept:"release",def:"האם אפשר להתקין את האפליקציה מהחנות, ומה מצב הגרסה האחרונה בבדיקה של גוגל.",how:"דף החנות הציבורי נבדק כל שעה; Play Console, כשהוא מחובר, מוסר את מצב גרסת הייצור.",src:"Google Play, Play Console",owner:"מוצר ושחרורים",
 calc(C){const GP=C.GP,top=C.top,RL=C.RL,d=C.d,pt=hm(d.playAt),off=GP.gone;
  return {s:GP.s,w:GP.s==="ok"?"באוויר":off?"לא נפתח":GP.s==="bad"?"נדחתה":"",big:off?"לא נפתח":top?esc(top.name||""):d.play==="live"?"באוויר":"-",unit:top&&!off?(RS[top.state]||["מצב לא ידוע"])[0]:"",lines:[!off&&C.nxt?"באוויר בחנות. הגרסה הבאה, "+esc(C.nxt.name||"")+": "+(RS[C.nxt.state]||["מצב לא ידוע"])[0]:GP.txt,top&&!off?"לפי Play Console"+(RL.at?", נבדק ב-"+hm(RL.at):""):"",off||!top?(pt?"דף החנות הציבורי נבדק ב-"+pt+".":"דף החנות הציבורי נבדק כל שעה."):""],win:"עכשיו",foot:"מצב, לא זרם",
   att:off?{prio:0,ratio:0,text:"Google Play: הדף של האפליקציה בחנות לא נפתח, וייתכן שהיא הוסרה. לבדוק במייל וב-Play Console",short:"הדף של האפליקציה בחנות לא נפתח",w:"לא נפתח"}:{prio:0,ratio:0,text:"Google Play: הגרסה החדשה נדחתה בבדיקה של גוגל. הסיבה במייל ובקונסול",short:"גרסה חדשה נדחתה בבדיקה של גוגל",w:"נדחתה"},
   drill:[RL&&RL.list&&RL.list.length?{h:"גרסאות בחנות",html:'<ul class="kv">'+RL.list.map(r=>kv(esc(r.name||"")+(r.code?' <small class="flat">('+n(r.code)+")</small>":""),(RS[r.state]||[esc(r.state||"")])[0])).join("")+"</ul>"}:null]}}};
REG.rating={name:"דירוג בחנות",dept:"release",def:"הדירוג הממוצע ב-Google Play ומספר הדירוגים, מאז ההשקה.",how:"דוחות Google Play (באיחור של כמה ימים). תקין: 4.5 ומעלה; נשפט מ-5 דירוגים. היעד של 31.3 (לבקשתך, 19.11): 4.5 ומעלה עם 60 דירוגים.",src:"Google Play",owner:"מוצר ושחרורים",
 calc(C){const RA=C.d.rating&&C.d.rating.ok?C.d.rating:null,s=!RA?"nodata":RA.n<5?"early":RA.avg>=4.5?"ok":"warn",left=RA?Math.max(0,60-RA.n):60;
  return {s,at:RA&&RA.at?hm(RA.at):"",w:s==="warn"?"מתחת ל-4.5":"",tt:"התנאי ל-31.3: 4.5 ומעלה ו-60 דירוגים",v:RA?RA.avg:null,big:RA&&RA.avg!=null?gF("stars",RA.avg):"-",unit:RA?"★ מתוך 5":"",gl:RA?n(Math.min(100,RA.n/60*100))+"% מהדרך ל-60 דירוגים":"",gp:RA?RA.n/60:0,
   lines:[RA?"<b>"+n(RA.n)+"</b> דירוגים, "+n(RA.txt)+" מהם עם ביקורת כתובה":"הדירוגים לא הגיעו עכשיו מ-Google Play",RA?(left?"עד היעד של 31.3 (דירוג 4.5 ומעלה ו-60 דירוגים) חסרים עוד <b>"+n(left)+"</b>":"יש מספיק דירוגים ליעד של 31.3 (60)"):"",RA&&RA.own?"הממוצע מחושב מהביקורות":"",RA&&RA.last?"נתון אחרון מ-"+dm(RA.last):""],win:"מאז ההשקה",foot:"Google Play, באיחור של כמה ימים",
   drill:[]}}};
REG.crashes={name:"קריסות של האפליקציה",dept:"release",def:"כמה פעמים האפליקציה קרסה בשבוע, ובאיזה חלק מהמכשירים שפתחו אותה.",how:"גוגל אנליטיקס: מכשירים שהאפליקציה קרסה בהם, חלקי המכשירים שפתחו אותה בשבוע. תקין: עד 1% מהמכשירים. מעל זה צהוב, ואדום כשגם הקצה הנמוך של הטווח מעל 1.09%, הרף של Google Play. מחושב רק מ-50 מכשירים ומעלה. אחרי שחרור גרסה שומר הקריסות משווה ל-7 הימים שלפניו.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const ev=C.ev,E0=C.E0,E1=C.E1,ge=C.ge,A=C.W&&C.W.app,cr=ev?ge(E0,"app_exception"):null,cu=ev?ge(E0,"app_exception",1):null,crp=ev?ge(E1,"app_exception"):null,SVc=C.W&&C.W.savers,tot=SVc&&SVc.session_start!=null?SVc.session_start:null,rate=cu!=null&&tot?cu/tot*100:null;
  const s=!ev||tot==null?"nodata":tot<50?"early":rate<=1?"ok":wil(cu,tot)[0]>1.09?"bad":"warn";
  return {s,tt:"הרף: עד 1% מהמכשירים",w:s==="bad"?"הרבה קריסות":s==="warn"?"מעט יותר מהרגיל":"",v:cr,big:n(cr),unit:cr===1?"קריסה":"קריסות",dl:delta(cr,crp),prev:crp!=null?n(crp):"",lines:[rate!=null?"<b>"+pc(rate)+"</b> מהמכשירים שפתחו את האפליקציה ("+n(cu)+" מתוך "+n(tot)+")":ev&&tot!=null?"אין עדיין מספיק מכשירים כדי לשפוט":ev?"מספר המכשירים שפתחו את האפליקציה לא הגיע עכשיו":"גוגל אנליטיקס לא ענה","תקין: עד 1% מהמכשירים"],win:rng(C.W&&C.W.W),foot:"גוגל אנליטיקס",
   chart:C.W&&C.W.e28&&C.W.e28.app_exception?spark(C.W.e28.app_exception.a.map((x,i)=>x+C.W.e28.app_exception.w[i]),C.D28.map(dm)):"",
   att:{prio:6,ratio:rate!=null?1/Math.max(rate,.01):1,text:"קריסות: "+n(cr)+" בשבוע, "+pc(rate)+" מהמכשירים",short:s==="bad"?"הרבה קריסות באפליקציה":"קצת יותר קריסות"},
   today:C.Ed?{big:n(C.sofar("app_exception")),unit:"קריסות היום",lines:["30 הדקות האחרונות: <b>"+n(C.rt("app_exception"))+"</b>"]}:null}}};
REG.saves={name:"שמירת רכב אחרי בדיקה",dept:"release",def:"איזה חלק מהמכשירים באפליקציה שבדקו רכב השבוע שמרו אותו ברשימה. שמירה היא הרגע שמחזיר אנשים.",how:"גוגל אנליטיקס: מכשירים ששמרו רכב חלקי מכשירים שבדקו רכב, 7 ימים מלאים. בלי יעד: המספר זז כשהאפליקציה משתנה, ולכן נבחן בכל גרסה חדשה. אחוז מחושב מ-50 מכשירים ומעלה.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const SV=C.W&&C.W.savers,SP=C.W&&C.W.saversP,Lu=SV?SV.car_lookup||0:null,Su=SV?SV.car_save||0:null,r=Lu>=50?Su/Lu*100:null,rp=SP&&SP.car_lookup>=50?(SP.car_save||0)/SP.car_lookup*100:null;
  const s=!SV?"nodata":Lu<50?"early":"ref",D=C.W&&C.W.door,g=(k,i)=>D&&D[k]?D[k][i]:0;
  return {s,w:"",v:r,big:r!=null?pc(r):SV?n(Su):"-",unit:r!=null?"מהבודקים":SV?"שמרו":"",dl:delta1(r,rp),gl:"",gp:0,gn:SV&&r==null?"מעט מדי מכשירים בדקו רכב השבוע כדי לחשב אחוז: "+n(Su)+" שמרו מתוך "+n(Lu):"",
   lines:[SV?"<b>"+n(Su)+"</b> מכשירים שמרו, מתוך "+n(Lu)+" שבדקו":"אין נתון מגוגל אנליטיקס על מכשירים ששמרו רכב"],win:rng(C.W&&C.W.W),foot:"מכשירים באפליקציה",
   chartT:"כמה שמירות היו בשבוע, באפליקציה ובאתר יחד",chart:C.ENDS.length&&C.SR&&C.SR.car_save?bars(C.ENDS.map(e=>({l:dm(e),v:C.wsum("car_save",e)}))):"",
   att:{prio:6,ratio:r!=null?r/15:1,text:"שמירת רכב: "+pc(r)+" מהבודקים",short:"מעט שומרים רכב אחרי בדיקה"},
   drill:[D&&(D.shown||D.overview||D.menu||D.home)?{h:"תיק הרכב: מאיפה פותחים אותו (מגרסה 1.38)",html:'<ul class="kv">'+kv("הצגת השורה «פתיחת תיק»",n(g("shown",0)),"שבוע קודם "+n(g("shown",1)))+kv("תיקים שנפתחו מהשורה",n(g("overview",0)),"שבוע קודם "+n(g("overview",1)))+kv("תיקים שנפתחו מהתפריט",n(g("menu",0)))+kv("תיקים שנפתחו ממסך הבית",n(g("home",0)))+"</ul>"+note(g("shown",0)>=20?"מתוך מי שראה את השורה, "+n1(g("overview",0)/Math.max(1,g("shown",0))*100)+"% פתחו תיק.":"עדיין מעט הצגות של השורה כדי לחשב אחוז.")}:null]}}};
REG.return7={name:"רכב שמור מחזיר אנשים?",dept:"release",def:"פי כמה חוזרים בשבוע הראשון מי ששמרו רכב ביום ההתקנה, לעומת מי שלא שמרו. «חזרו» כאן: פתחו את האפליקציה באחד הימים 1 עד 7 שאחרי יום ההתקנה.",how:"גוגל אנליטיקס, מי שהתקין מגרסה 1.36 (מ-21.10) ועבר עליו שבוע שלם. שני כללים נשענים על המספר: תיק הרכב (פי 1.5) והאפליקציה לאייפון (פי 3). מחושב כשיש 40 ששמרו, 5 מהם חזרו, ו-20 לפחות שלא שמרו.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const W=C.W,end=C.end,Cq=W&&W.coh,mat=end?addD(end,-7):null;let I=0,Sv=0,N1=0,N0=0,R1=0,R0=0,Est=0;
  for(const day in Cq||{}){if(day<QF)continue;const o=Cq[day],sv=o[1];I+=o[0];Sv+=o[1];Est+=o[4]||0;if(day<=mat){N1+=sv;N0+=Math.max(0,o[0]-sv);R1+=o[2];R0+=o[3]}}
  const r1=N1?R1/N1*100:null,r0=N0?R0/N0*100:null,x=r1==null||r0==null?null:r0>0?r1/r0:r1>0?Infinity:null;let s,w,r;
  if(!W||!end||end<QF){s="wait";w="ממתין לנתונים";r="הנתונים מתחילים עם 1.36: כל יום התקנות נכנס לחשבון שבוע אחרי שהותקן."}
  else if(!Cq){s="nodata";r="גוגל אנליטיקס לא ענה."}
  else if(N1<40||R1<5||N0<20){s="early";r="מעט נתונים עדיין: "+n(N1)+" ששמרו ו-"+n(R1)+" שחזרו, מתוך מי שעבר עליו שבוע שלם. נשפט מ-40 ששמרו, 5 שחזרו ו-20 שלא שמרו."}
  else if(x>=3){s="ok";w="השמירה מחזירה";r="מי ששמר רכב חוזר פי 3 או יותר: השמירה היא המנוף, וכדאי לחזק את רגע השמירה אחרי בדיקה."}
  else{const se=Math.sqrt(1/R1-1/N1+1/Math.max(R0,1)-1/N0),lo=x*Math.exp(-1.645*se);s="ref";w="";r=lo<=1?"אין עדיין הוכחה שמי ששמר חוזר יותר: ההפרש קטן מטווח הטעות. שני הכללים (פי 1.5 לתיק הרכב, פי 3 לאייפון) לא התקיימו.":"מי ששמר חוזר יותר, אבל "+(x>=1.5?"פחות מפי 3, ולכן כלל האייפון לא התקיים.":"פחות מפי 1.5, ולכן שני הכללים לא התקיימו.")}
  return {s,w,v:x,big:x==null?"-":x===Infinity?"רק הם חזרו":xT(x),unit:x==null?"":"שומרים מול לא שומרים",tt:"הכללים: פי 1.5 ופי 3",read:r,lines:[r1!=null?"חזרו: <b>"+pc(r1)+"</b> ממי ששמרו, <b>"+pc(r0)+"</b> ממי שלא":"",s==="early"||s==="wait"?"":"הכללים: פי 1.5 לתיק הרכב, פי 3 לאפליקציה לאייפון"],win:"התקנות מ-"+dm(QF)+(mat?" עד "+dm(mat):""),foot:C.td<="2027-01-03"?"הבדיקה הבאה של כלל האייפון: 3.1.2027":"",
   drill:[s==="wait"||!Cq?null:{h:"אותה שאלה, מול כל מי שהתקין",html:note("כאן «לא שמר» הוא כל מי שהתקין ולא שמר באותו יום, גם מי שלא בדק רכב, ו«חזר» הוא מי שפתח את האפליקציה בימים 1 עד 7, בלי יום ההתקנה. לכן המספרים שונים מהטבלה הראשית.")+'<ul class="kv">'+kv("התקינו מגרסה 1.36 והלאה",n(I),"מ-"+dm(QF)+" עד "+(end?dm(end):"-")+", בישראל")+kv("שמרו רכב ביום ההתקנה",n(Sv)+(I?' <small class="flat">('+pc(Sv/I*100)+")</small>":""),"אחוז השומרים מתוך המתקינים")+kv("חזרו בתוך 7 ימים, מי ששמר",N1?n(R1)+" מתוך "+n(N1)+' <small class="flat">('+pc(r1)+")</small>":"-","התקנות שעבר עליהן שבוע שלם"+(mat&&mat>=QF?" (עד "+dm(mat)+")":""))+kv("חזרו בתוך 7 ימים, מי שלא שמר",N0?n(R0)+" מתוך "+n(N0)+' <small class="flat">('+pc(r0)+")</small>":"-","")+kv("פי כמה חוזרים מי ששמרו",x==null?"-":x===Infinity?"רק הם חזרו":xT(x),"הכללים: פי 1.5 ופי 3")+"</ul>"+(Est?note("הערכה: האפליקציה לא שולחת כרגע את יום ההתקנה, ולכן "+n(Est)+" שמירות וחזרות שויכו לפי התאריך שלהן."):"")}]}}};
// the save plan (CEO 24.11.2026): saves by door per 100 checks, alerts by kind, and saver return at 7, 30 and 60 days. Context rows: no goal,
// no colour judgement; numbers show from the first answer (strategy: x1.5 at 30 days stands beside the 7-day line, the line itself unchanged)
const DOOR_HE={star:"הכוכב",menu:"תפריט הרכב",file:"תיק הרכב",recv:"אחרי הבדיקה",buy_ask:"שאלת הקנייה",plus:"«+»",compare:"השוואה",end:"סוף הדף",other:"אחר"};
REG.saveDoor={name:"שמירות לפי כפתור",dept:"release",def:"כמה שמירות רכב יש לכל 100 בדיקות, לפי הכפתור שממנו שמרו, באפליקציה ובאתר. לידן: איזה חלק מהשמירות בוטל.",how:"גוגל אנליטיקס: שמירות והסרות לפי הכפתור שנלחץ, חלקי הבדיקות, 7 ימים מלאים. שמירה שחזרה ב«ביטול», שניות אחרי הסרה, לא נספרת כשמירה חדשה. הכוכב כולל את כפתור השמירה של כל לשונית.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const D=C.W&&C.W.sdoor;if(!D)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};const sum=o=>Object.values(o).reduce((a,b)=>a+b,0),per=(o,i)=>o[i].checks?sum(o[i].save)/o[i].checks*100:null;
  const a=per(D.app,0),w=per(D.web,0),ap=per(D.app,1),row=(pf,he)=>{const o=D[pf][0],t=sum(o.save);return t?he+": "+Object.keys(o.save).sort((x,y)=>o.save[y]-o.save[x]).map(k=>DOOR_HE[k]+" <b>"+n1(o.save[k]/(o.checks||1)*100)+"</b>").join(", ")+" לכל 100 בדיקות; הוסרו "+pc(Math.max(0,sum(o.unsave)-(o.undo||0))/t*100):he+": אין שמירות"};
  return {s:"ref",v:a,big:a!=null?n1(a):"-",unit:"שמירות לכל 100 בדיקות באפליקציה",dl:delta1(a,ap),lines:[row("app","אפליקציה"),row("web","אתר")+(w!=null?" (סך "+n1(w)+")":"")],win:rng(C.W.W),foot:"שורת הקשר, בלי יעד"}}};
REG.alerts={name:"התראות לטלפון",dept:"release",def:"כמה התראות נשלחו לרכבים שמורים בכל שבוע, לפי סוג, וכמה מהן נפתחו.",how:"גוגל אנליטיקס: התראות שהאפליקציה הציגה והתראות שנפתחו, לפי סוג, ארבעה שבועות. באפליקציה בלבד, ממכשירים שלא כיבו את הסטטיסטיקה.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const A=C.W&&C.W.alerts,AK={owner:"בעלות חדשה",stl:"הסדר פשרה חדש",svc:"תזכורת טיפול",test:"טסט שעומד לפוג",recall:"ריקול חדש",doc:"תוקף ביטוח ומסמכים",status:"ירידה מהכביש",mods:"שינוי רשום"};
  if(!A)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};let S=0,O=0;const L=[],K=[];
  for(const k of Object.keys(A).sort()){let s=0,o=0;for(const wk in A[k]){s+=A[k][wk][0];o+=A[k][wk][1]}S+=s;O+=o;const nm=AK[k]||k;if(s)K.push([nm,s]);L.push(esc(nm)+": <b>"+n(s)+"</b> נשלחו, "+n(o)+" נפתחו"+(s?" ("+pc(o/s*100)+")":""))}
  K.sort((x,y)=>y[1]-x[1]);
  return {s:S?"ref":"early",big:S?pc(Math.min(1,O/S)*100):"-",unit:S?"מההתראות נפתחו":"עוד לא נשלחו התראות",lines:L.length?L:["אין התראות בארבעת השבועות"],win:"ארבעה שבועות עד "+(C.end?dm(C.end):"-"),foot:"שורת הקשר, בלי יעד",sent:S,opened:O,kinds:K}}};
REG.retWin={name:"שומרים מול לא שומרים: חזרה ב-7, 30 ו-60 יום",dept:"release",def:"פי כמה חוזרים מי ששמרו רכב ביום ההתקנה, לעומת מכשירים חדשים שבדקו רכב ולא שמרו באותו יום, בתוך 7, 30 ו-60 יום. כל חלון נספר רק על שבועות התקנה שעבר עליהם החלון כולו.",how:"גוגל אנליטיקס: מכשירים חדשים בישראל שבדקו רכב, מהבדיקה הראשונה אל ביקור חדש בתוך החלון, גם באותו יום. מי ששמר רק בימים שאחרי ההתקנה נשאר בקבוצה שלא שמרה, כי הוא כבר חזר. הטווח הוא טווח הטעות (90%). נשאל פעם ביום.",src:"גוגל אנליטיקס",owner:"מדידה",
 calc(C){const R=C.W&&C.W.retWin;if(!R)return {s:"nodata",big:"-",lines:["אין נתון מגוגל אנליטיקס"]};const L=[7,30,60].map(d=>{const o=R[d];if(!o||!o.s.n)return d+" ימים: עוד אין שבוע התקנה שעבר עליו החלון";const q=retX(o);return d+" ימים: "+(q?"<b>"+xT(q.x)+"</b>, "+retR(q):"-")+" (שמרו "+n(o.s.n)+", מהם חזרו "+n(o.s.back)+"; לא שמרו "+n(o.ns.n)+", מהם חזרו "+n(o.ns.back)+")"});
  const q30=retX(R[30]),v30=q30?q30.x:null;return {s:v30!=null?"ref":"early",v:v30,big:v30!=null?xT(v30):"-",unit:"ב-30 ימים",tt:"הכלל של תיק הרכב: פי 1.5 בתוך 7 ימים",lines:L,win:"התקנות מ-"+dm(R.from||"2026-10-21"),foot:"שורת הקשר, בלי יעד"}}};
// live goals that only the server computes (day-1 return, a save on install day): the week it last judged and the target now
function lgReg(k){return C=>{const i=lgItem(C,k);if(!i)return {s:"nodata",lines:["היעדים החיים עוד לא חושבו"]};const f=x=>gF(i.u,x),wk=lgWin(i);
 return {s:i.v==null?"nodata":i.watch?(i.s==="early"?"early":"ref"):i.tgt==null&&i.s==="cal"?"cal":i.s,v:i.v,big:f(i.v),watch:i.watch,err90:i.lo!=null&&i.hi!=null?[f(i.lo),f(i.hi)]:null,pooled:i.pooled,tt:i.watch?"":i.T!=null?"היעד "+f(i.T):i.now!=null?"היעד "+f(i.now):"",gl:i.tgt!=null?"באותו שבוע: "+f(i.v)+" מול "+f(i.tgt):"",
  lines:[wk?(i.pooled?"4 שבועות יחד: ":i.watch?"השבוע שנמדד: ":"השבוע שנשפט: ")+rng(wk)+(i.lag?" (שבוע אחרי, כשהנתון שלם)":""):"",i.cur!=null?"הנוכחי: "+f(i.cur):""],win:wk?rng(wk):"",foot:i.watch?"מחושב בשרת פעם בשבוע, בלי יעד":"מחושב בשרת עם היעדים החיים, ונשפט כל יום ראשון"}}}
REG.d1={name:"חזרה למחרת, משתמשים חדשים",dept:"release",def:"איזה חלק מהמשתמשים החדשים באפליקציה חזרו אליה למחרת היום הראשון.",how:"גוגל אנליטיקס, קבוצות לפי יום הפתיחה הראשונה: מי שהיה פעיל ביום שאחרי, חלקי מי שפתח בפעם הראשונה. מחושב בשרת פעם בשבוע, שבוע אחרי, כשהנתון שלם; כשיש בשבוע פחות מ-100 התקנות, על 4 שבועות יחד. בלי יעד שבועי: מכמה עשרות התקנות טווח הטעות רחב, והמספר נשפט בכל גרסה חדשה של האפליקציה.",src:"גוגל אנליטיקס",owner:"מוצר",calc:lgReg("d1")};
REG.save1={name:"שמירת רכב ביום ההתקנה",dept:"release",def:"איזה חלק מההתקנות החדשות שמרו רכב כבר ביום ההתקנה.",how:"גוגל אנליטיקס: התקנות שבהן נשמר רכב ביום ההתקנה, חלקי כל ההתקנות של השבוע. מחושב בשרת פעם בשבוע; כשיש בשבוע פחות מ-100 התקנות, על 4 שבועות יחד. בלי יעד שבועי: המספר נשפט בכל גרסה חדשה של האפליקציה.",src:"גוגל אנליטיקס",owner:"מוצר",calc:lgReg("save1")};
REG.shareOpen={name:"איפה נשבר השיתוף?",dept:"release",def:"כמה מהבדיקות הגיעו ללחיצה על שיתוף הדוח, כמה מהלחיצות הפכו לשיתוף, וכמה שיתופים הביאו מישהו.",how:"גוגל אנליטיקס, 28 ימים מלאים: לחיצות על שיתוף של דוח רכב חלקי הבדיקות; שיתופים של תמונת הדוח חלקי הלחיצות (PDF והשוואה לא נכללים בשני אלה); וכניסות מקישור ששותף חלקי כל השיתופים. הקווים: 2% לוחצים, 30% משלימים, כניסה אחת לכל 10 שיתופים. נשפט רק כשכל הטווח מתחת לקו. באפליקציה מגרסה 1.39, ובאתר מ-22.11, נספרת פתיחת תפריט השיתוף של הטלפון, ולא מה שנבחר בו.",src:"גוגל אנליטיקס",owner:"מוצר ושחרורים",
 calc(C){const ev=C.ev,E0=C.E0,E2=C.E2,ge=C.ge,W=C.W,L4=ge(E2,"car_lookup"),XT=W&&W.shareTap||[0,0,0],O4=Math.max(0,ge(E2,"share_open")-XT[2]),Lw=ge(E0,"car_lookup"),Ow=Math.max(0,ge(E0,"share_open")-XT[0]),Sw=ge(E0,"share"),K=W&&W.shareKind,Im=K&&K[0]&&K[0].img!=null?K[0].img:null,sh=W&&W.shared,Aw=sh?sh[0].web+sh[0].app:null;
  const o=L4?O4/L4*100:null,R=L4?wil(O4,L4):[null,null],cp=Im!=null&&Ow?Math.min(1,Im/Ow)*100:null,a=Sw&&Aw!=null?Aw/Sw:null;let s,w,r;
  if(!ev){s="nodata";r="גוגל אנליטיקס לא ענה."}
  else if(L4<200){s="early";r="מעט בדיקות כדי לשפוט ("+n(L4)+", צריך 200)."}
  else if(R[1]<2){s="warn";w="מעטים לוחצים";r="פחות מ-2% מהבדיקות מגיעות ללחיצה על שיתוף, גם בקצה הגבוה של טווח הטעות: חסרה סיבה לשתף."}
  else if(cp!=null&&Ow>=20&&wil(Im,Ow)[1]<30){s="warn";w="מעטים משלימים";r="הרבה לוחצים ומעטים משתפים בפועל: כדאי לבדוק את תפריט השיתוף."}
  else if(a!=null&&Sw>=10&&a<.1){s="warn";w="שיתופים בלי כניסות";r="משתפים, אבל כמעט אף אחד לא מגיע מהקישור."}
  else if(o<2){s="ref";r="קרוב לקו של 2%: ההפרש קטן מטווח הטעות ("+n1(R[0])+"% עד "+n1(R[1])+"%), ולכן אי אפשר לומר שמעטים מדי לוחצים."}
  else{s="ok";w="אין שבר בולט";r="אין שבר בולט בשלבי השיתוף."}
  return {s,w,v:o,big:pc(o),unit:"מהבדיקות הגיעו ללחיצה על שיתוף",read:r,lines:[ev?"<b>"+n(O4)+"</b> לחיצות על שיתוף מתוך "+n(L4)+" בדיקות, ב-28 ימים":"",r],win:rng(W&&W.M),foot:"28 ימים",
   drill:[ev?{h:"שלבי השיתוף, השבוע",html:'<ul class="kv">'+kv("בדיקות רכב",n(Lw),rng(W&&W.W)+" · אפליקציה ואתר")+kv("לחצו על שיתוף",n(Ow)+(Lw?' <small class="flat">('+pc(Ow/Lw*100)+")</small>":""),"מתוך הבדיקות")+(Im!=null?kv("פתחו את תפריט השיתוף של הטלפון עם התמונה",n(Im)+(cp!=null?' <small class="flat">('+pc(cp)+")</small>":""),"מתוך הלחיצות"):"")+kv("כל השיתופים, גם PDF והשוואה",n(Sw))+kv("נכנסו מקישור ששותף",n(Aw)+(a!=null?' <small class="flat">('+n1(a*10)+" לכל 10 שיתופים)</small>":""),"הרף: כניסה אחת לכל 10 שיתופים")+"</ul>"+note("הטלפון לא מוסר אם השיתוף באמת נשלח, ולכן המספר הוא של מי שהגיע לתפריט השיתוף.")}:null]}}};
REG.health={name:"תקינות השירות",dept:"data",def:"אחוז הבדיקות שקיבלו תשובה. כשל הוא רק כשמשרד התחבורה לא ענה או שלא התקבלה תשובה; מספר שלא נמצא במאגר אינו כשל.",how:"גוגל אנליטיקס: בדיקות שנכשלו מסיבה טכנית (משרד התחבורה לא ענה, בלי תשובה, חיבור, קוד) חלקי כל ניסיונות הבדיקה, 7 ימים מלאים. בדיקה שנעצרה אחרי זמן ההמתנה נחשבת כשל. הרף: עד 2% כשלים. מעל 3% אדום, רק כשיש לפחות 5 כשלים וגם הקצה הנמוך של טווח הטעות מעל 3%; אחרת צהוב. מחושב רק מ-50 ניסיונות ומעלה.",src:"גוגל אנליטיקס",owner:"נתונים",
 calc(C){const W=C.W,ev=C.ev,E0=C.E0,ge=C.ge,fk=W&&W.fails?W.fails[0]:null,tech=fk?(fk.source_down||0)+(fk.offline||0)+(fk.net_err||0)+(fk.js_err||0):null,att2=ev?ge(E0,"car_lookup")+ge(E0,"lookup_failed"):null,GF=tgoal(C,"failures_pct",C.end||C.td);let s,r=null;
  if(!fk||!ev)s="nodata";else if(att2<50)s="early";else{r=tech/att2*100;s=band(r,GF,true);if(s==="bad"&&(tech<5||GF&&wil(tech,att2)[0]<=GF[0]))s="warn"}
  const d=C.d,PS=C.PS,f1=W&&W.fails&&W.fails[1],a1=ev?ge(C.E1,"car_lookup")+ge(C.E1,"lookup_failed"):0,r1=f1&&a1>=50?((f1.source_down||0)+(f1.offline||0)+(f1.net_err||0)+(f1.js_err||0))/a1*100:null;
  return {s,prev:r1!=null?n1(100-r1)+"%":"",tt:GF?"הרף: "+n1(100-GF[1])+"% ומעלה":"",w:s==="bad"?"יותר מדי כשלים":s==="warn"?"מעט יותר כשלים":"",v:r,big:r!=null?n1(100-r)+"%":"-",unit:r!=null?"קיבלו תשובה":"",gl:r!=null?"כשלים: "+n1(r)+"%, הרף עד "+n1(GF[1])+"%":"",gp:r!=null?Math.min(1,GF[1]/Math.max(r,.01)):0,
   lines:[r!=null?"נכשלו <b>"+n(tech)+"</b> מתוך "+n(att2)+" ניסיונות":ev&&fk?"אין עדיין מספיק בדיקות כדי לשפוט":"אין נתון מגוגל אנליטיקס","מספר שלא נמצא במאגר לא נחשב כשל"],win:rng(W&&W.W),foot:"הרף: עד 2% כשלים",
   att:{prio:0,ratio:r!=null?GF[1]/Math.max(r,.01):1,text:"בדיקות שנכשלו: "+n1(r)+"%, הרף עד "+n1(GF[1])+"%",short:"",w:s==="bad"?"יותר מדי כשלים":s==="warn"?"מעט יותר כשלים":""},
   today:C.Ed?{big:n(C.sofar("lookup_failed")),unit:"בדיקות שנכשלו היום",lines:["מכל הסיבות, גם מספר שלא נמצא במאגר","30 הדקות האחרונות: <b>"+n(C.rt("lookup_failed"))+"</b> נכשלו, "+n(C.rt("app_exception"))+" קריסות"]}:null,
   drill:[{h:"בדיקות שלא החזירו תוצאה, לפי סיבה ("+rng(W&&W.W)+")",html:fk?'<ul class="kv">'+(Object.entries(fk).sort((a,b)=>b[1]-a[1]).map(e=>kv(KIND[e[0]]||esc(e[0]),n(e[1])+pvw(W.fails[1]?W.fails[1][e[0]]||0:null))).join("")||kv("אין","0"))+"</ul>":note("אין נתון")},
    {h:"מקורות הנתונים של המסך",html:'<ul class="kv">'+(Object.entries(d.errors||{}).map(e=>kv(esc(e[0]),'<span style="font-weight:400">'+esc(whyT(e[1]))+"</span>")).join("")||kv("כל המקורות ענו","✓"))+kv("אזור הזמן של גוגל אנליטיקס",!d.gaTz?"לא נבדק":d.gaTz.ok?(d.gaTz.tz==="Asia/Jerusalem"?"שעון ישראל ✓":esc(d.gaTz.tz||"לא ידוע")):"לא נבדק")+kv("דוחות Google Play",PS?"מחובר, עד "+dm(PS.last):"לא מחובר")+kv("Play Console",d.release&&d.release.ok?"מחובר":"לא מחובר")+"</ul>"}]}}};
REG.slow={name:"בדיקות איטיות",dept:"data",def:"איזה חלק מהבדיקות לקחו יותר מ-5 שניות. מעל 10% זה דורש תשומת לב; הבעיה בדרך כלל אצל משרד התחבורה.",how:"גוגל אנליטיקס, משך הבדיקה בקבוצות (עד 2, 2 עד 5, 5 עד 10, מעל 10 שניות), 7 ימים מלאים. מחושב רק מ-50 בדיקות ומעלה.",src:"גוגל אנליטיקס",owner:"נתונים",
 calc(C){const DU=C.W&&C.W.dur,sl=o=>{const k=(o.lt2||0)+(o["2to5"]||0)+(o["5to10"]||0)+(o.gt10||0);return k?{k,p:((o["5to10"]||0)+(o.gt10||0))/k*100,p10:(o.gt10||0)/k*100}:null},c=DU?sl(DU[0]):null,p=DU?sl(DU[1]):null,s=!c?"nodata":c.k<50?"early":c.p>10?"warn":"ok";
  return {s,tt:"הרף: עד 10%",w:s==="warn"?"מעל 10%":"",v:c?c.p:null,big:c?pc(c.p):"-",unit:c?"לקחו יותר מ-5 שניות":"",dl:c&&p?delta1(c.p,p.p):"",prev:p&&p.k>=50?pc(p.p):"",lines:[c?"מתוך "+n(c.k)+" בדיקות. יותר מ-10 שניות: <b>"+pc(c.p10)+"</b>":"אין נתון על משך הבדיקות","עד 10% זה תקין"],win:rng(C.W&&C.W.W),foot:"גוגל אנליטיקס",
   att:s==="warn"?{prio:6,ratio:10/c.p,text:"בדיקות איטיות: "+n1(c.p)+"% מהבדיקות לקחו יותר מ-5 שניות",short:"",w:"מעל 10%"}:null,
   drill:[DU?{h:"לפי משך ("+rng(C.W.W)+")",html:'<ul class="kv">'+[["lt2","עד 2 שניות"],["2to5","2 עד 5 שניות"],["5to10","5 עד 10 שניות"],["gt10","יותר מ-10 שניות"]].map(x=>kv(x[1],n(DU[0][x[0]]||0)+(DU[1]?' <small class="flat">(שבוע קודם '+n(DU[1][x[0]]||0)+")</small>":""))).join("")+"</ul>"}:null]}}};
REG.bots={name:"הבוטים",dept:"ops",def:"כל המשימות האוטומטיות: כמה רצו כמו שצריך מתוך כולן. בוט שנכשל מטופל אוטומטית; כאן רואים שזה קרה.",how:"לוח הבוטים, מתעדכן כל חצי שעה: הריצה האחרונה של כל משימה מתוזמנת. באיחור: לא רצה זמן ארוך מהרגיל שלה (ועוד רבע, ולפחות שעה וחצי). רץ עכשיו: ריצה בעיצומה.",src:"GitHub Actions",owner:"תפעול",
 calc(C){const BL=C.BL,BO=C.BO,okN=BL?BL.filter(o=>o.st[0]==="ok").length:0,probs=BL?BL.filter(o=>o.st[0]!=="ok"):[],bad=BL?BL.filter(o=>o.st[0]==="bad"||o.st[0]==="warn"):[],s=!BL?"nodata":probs.some(o=>o.st[0]==="bad")?"bad":probs.some(o=>o.st[0]==="warn")?"warn":"ok";
  return {s,w:s==="bad"?"בוט נכשל":s==="warn"?"בוט באיחור":"",v:okN,big:BL?n(okN):"-",unit:BL?"מתוך "+n(BL.length)+" תקינים":"",gp:BL?okN/BL.length:0,gl:BL?n(okN/BL.length*100)+"% רצים כרגיל":"",
   lines:[BL?(probs.length?probs.slice(0,3).map(o=>esc(o.he)+": "+o.st[1]).join(", ")+(probs.length>3?" ועוד "+n(probs.length-3):""):"כל המשימות האוטומטיות רצות כרגיל"):"לוח הבוטים לא הגיע עכשיו",BO&&BO.at?"הלוח עודכן "+hm(BO.at):""],win:"עכשיו",foot:"GitHub Actions",
   dots:BL?'<span class="dots">'+BL.map(o=>'<span class="s-'+o.st[0]+'" title="'+esc(o.he+": "+o.st[1])+'"></span>').join("")+"</span>":"",
   att:bad.length?{prio:7,ratio:.5,text:"בוטים: "+bad.slice(0,3).map(o=>o.he+" ("+o.st[1]+")").join(", ")+(bad.length>3?" ועוד "+n(bad.length-3):""),short:"",w:bad.some(o=>o.st[0]==="bad")?"בוט נכשל":"בוט באיחור"}:null,
   drill:[{h:"כל הבוטים",html:botTable(BL)}]}}};
const wtx=t=>String(t||"").replace(/ ו-(?=[א-ת])/g," ו").replace(/כל יום ב-((?:\d\d:\d\d(?:, | ו-)){3,}\d\d:\d\d)/g,(m,x)=>{const a=x.match(/\d\d:\d\d/g),v=y=>+y.slice(0,2)*60+ +y.slice(3),d=v(a[1])-v(a[0]);return a.every((y,i)=>!i||v(y)-v(a[i-1])===d)?(d===60?"כל שעה":"כל "+n1(d/60)+" שעות")+", מ-"+a[0]+" עד "+a[a.length-1]:m});
function botTable(BL,dept){if(!BL)return note("לוח הבוטים לא הגיע עכשיו.");const RK={bad:0,warn:1,nodata:2,early:3,ok:4},GO=["ניטור","נתונים","גוגל","תוכן ושיווק","פריסה","אחר"];
 const L2=BL.filter(o=>!dept||o.dept===dept).slice().sort((a,b)=>RK[a.st[0]]-RK[b.st[0]]||GO.indexOf(a.gr)-GO.indexOf(b.gr)||a.he.localeCompare(b.he,"he"));
 return L2.length?'<div class="tw"><table class="t"><thead><tr><th>בוט</th><th>מתי רץ</th><th>ריצה אחרונה</th><th>מצב</th></tr></thead><tbody>'+L2.map(o=>'<tr><td class="w">'+esc(o.he)+'<small style="display:block;color:var(--muted)">'+(BD[o.f]?esc(BD[o.f]):esc(o.gr))+'</small></td><td>'+esc(o.w?wtx(o.w):every(o.p))+"</td><td>"+(o.t?(o.u&&o.u.indexOf("https://github.com/")===0?'<a href="'+esc(o.u)+'" target="_blank" rel="noopener">'+hm(o.t)+"</a>":hm(o.t)):"-")+(o.run?'<small style="display:block;color:var(--muted)">הריצה הקודמת</small>':"")+"</td><td>"+chip(o.st[0],o.st[1])+"</td></tr>").join("")+"</tbody></table></div>":note("אין בוטים במחלקה הזאת.")}
REG.alerts24={name:"תקלות",dept:"ops",def:"תקלות שהבוטים מצאו ועוד לא נסגרו, ומה הן אומרות.",how:"יומן התקלות הפתוחות של הבוטים, והמבזקים של 24 השעות האחרונות. תקלה שקטה מטופלת לבד או בשרשור האחראי, והיא שורה בהודעת הבוקר בטלגרם. תקלה רועשת היא כזו שצלצלה בטלגרם: האתר לא עובד, משהו מחכה לך, או תקלה שפתוחה כבר יותר מיממה.",src:"הבוטים",owner:"תפעול",
 calc(C){const F=C.d.flashes,fl=F||[],op=C.d.open,rec=f=>!f.q&&f.l==="alert"&&Date.now()-Date.parse(f.t)<864e5,txt=x=>vrs(String(x||"").replace(/\s*פירוט:[\s\S]*$/,"").slice(0,140));
  const loud=op?op.filter(o=>!o.q):fl.filter(rec),quiet=op?op.filter(o=>o.q):[],k=loud.length,s=k?"warn":op?"ok":"nodata",x0=loud[0]||quiet[0];
  return {s,w:k?n(k)+" פתוחות":quiet.length?"בטיפול":"שקט",v:k,quiet:quiet.length,crit:loud.filter(o=>o.c).length,big:s==="nodata"?"-":n(k),unit:k===1?"תקלה פתוחה":"תקלות פתוחות",lines:[s==="nodata"?"יומן התקלות לא נקרא עכשיו":x0?txt(x0.x):"אין תקלות פתוחות"],win:"עכשיו",foot:"הבוטים",
   drill:[{h:"מה הבוטים דיווחו לאחרונה",html:flashList(fl,null,15)}]}}};
// a change in words: «עלייה של 5%», «ירידה של 13%», «בלי שינוי»
const chgN=x=>Math.abs(x)<.5?"בלי שינוי":(x>0?"עלייה":"ירידה")+" של "+(Math.abs(x)<10?n1(Math.abs(x)):n(Math.abs(x)))+"%";
const vrs=t=>esc(t).replace(/(\d+\.\d+\.\d+)-d(\d+)\b/g,"$1, $2 ימים אחרי העלייה").replace(/\b\d+\.\d+(?:\.\d+)?(?:-[a-z]\w*)?\b|\/live\b/g,'<bdi dir="ltr" class="nw">$&</bdi>');
function flashList(fl,dept,k){const L=(fl||[]).filter(f=>!dept||(FDEPT[f.k]||"ops")===dept).slice(0,k||12);if(!L.length)return note("הבוטים לא דיווחו על דבר.");
 return '<ul class="kv">'+L.map(f=>{const raw=String(f.x||"").replace(/\s*פירוט:[\s\S]*$/,""),fx=/^\s*✅\s*(טופל|בוצע)?\s*:?\s*/.exec(raw),x=fx?raw.slice(fx[0].length):raw,al=!fx&&(f.l==="alert"||f.l==="wait");
  return "<li><span>"+(al&&!f.q?'<span class="lv alert">●</span> ':"")+"<b>"+esc(FK[f.k]||f.k)+":</b> "+vrs(x)+(f.u&&/^https:\/\//.test(f.u)?' <a class="nw" href="'+esc(f.u)+'" target="_blank" rel="noopener">'+(/^https:\/\/github\.com\//.test(f.u)?"לריצה":"לפתוח")+' ‹</a>':"")+"<small>"+hm(f.t)+(fx?" · טופל":al&&f.q===2?(f.l==="wait"?" · נסגר":" · נסגרה"):al&&f.q?" · בטיפול":"")+"</small></span></li>"}).join("")+"</ul>"}
REG.auto={name:"שינויים אוטומטיים",dept:"ops",def:"התחומים שבהם הבוטים רשאים לשנות דברים לבד (אוטופיילוט), ומה הם שינו לאחרונה.",how:"יומן האוטופיילוט: מצב כל אזור (פועל, בתצפית, כבוי) והשינויים האחרונים. כל שינוי נבדק אחרי שבוע ומוחזר לבד אם המדד שלו ירד.",src:"יומן האוטופיילוט",owner:"תפעול",
 calc(C){const A=C.d.auto,ZN={A:"לוח החלטות (בדיקות בזמנים קבועים)",B:"שיווק ותוכן",C:"ניסויי ניסוח",D:"הודעות באפליקציה",E:"סידור המסך",SEO:"SEO"},MD={on:["ok","פועל"],observe:["wait","רק צופה, לא משנה"],off:["cal","כבוי"]},RSx={kept:"נשאר",reverted:"הוחזר",pending:"בבדיקה"},on=A?Object.values(A.modes||{}).filter(x=>x==="on").length:null;
  return {s:A?"ref":"nodata",v:on,big:A?n(on):"-",unit:A?"תחומים פעילים מתוך "+n(Object.keys(ZN).length):"",lines:[A?Object.keys(ZN).filter(z=>(A.modes||{})[z]==="on").map(z=>ZN[z]).join(", ")||"אף תחום לא פועל":"אין עדיין יומן שינויים",A&&A.rows&&A.rows.length?(A.rows[0].d?"ב-"+dm(A.rows[0].d)+": ":"לאחרונה: ")+esc(A.rows[0].x||"").slice(0,100):""],win:A&&A.at?"עודכן "+dm(String(A.at).slice(0,10)):"",foot:"אוטופיילוט",
   drill:[A?{h:"מצב כל תחום",html:'<ul class="kv">'+Object.keys(ZN).map(z=>{const m=MD[(A.modes||{})[z]]||MD.off;const t=z==="E"&&(A.modes||{})[z]!=="on"?"לא אושר עדיין":m[1];return kv(ZN[z],m[0]==="ok"?chip("ok",t):esc(t))}).join("")+"</ul>"}:null,
    A?{h:"מה נבדק ומה שונה לאחרונה",html:(A.rows||[]).length?'<ul class="kv">'+A.rows.slice(0,12).map(r=>kv("<b>"+esc(ZN[r.z]||r.z||"")+":</b> "+(r.m==="observe"?"היה משנה: ":"")+esc(r.x||"")+(RSx[r.r]?' <span class="note">('+RSx[r.r]+")</span>":""),r.d?dm(r.d):"")).join("")+"</ul>":note("עוד לא היו שינויים.")}:null]}}};
REG.active28={name:"מכשירים פעילים ב-28 ימים",dept:"strategy",def:"כמה מכשירים בישראל השתמשו באפליקציה ב-28 הימים האחרונים.",how:"גוגל אנליטיקס, משתמשים פעילים בישראל, 28 ימים מלאים. בלי יעד: המספר נגזר מההתקנות ומהחזרה.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const A=C.W&&C.W.app,mau=A?A[2].activeUsers:null,s=mau==null?"nodata":"ref";
  return {s,v:mau,big:n(mau),unit:"",gl:"",gp:0,lines:[A?"מכשירים בחו\"ל, לא נספרים: "+n(A[2].abroadActive):""],win:rng(C.W&&C.W.M),foot:"גוגל אנליטיקס",
   drill:[A?{h:"לפי גוגל אנליטיקס",html:'<ul class="kv">'+kv("מכשירים פעילים ב-28 ימים",n(A[2].activeUsers))+kv("מכשירים פעילים השבוע",n(A[0].activeUsers)+' <small class="flat">(שבוע קודם '+n(A[1].activeUsers)+")</small>")+(C.W.savers&&C.W.savers.session_start!=null?kv("פתחו את האפליקציה השבוע",n(C.W.savers.session_start)+pvw(C.W.saversP&&C.W.saversP.session_start),"מכשירים"):"")+"</ul>"}:null]}}};
REG.subs={name:"נרשמים למגזין",dept:"strategy",def:"כמה אנשים נרשמו למגזין של לוחית מאז 1.10.",how:"גוגל אנליטיקס, אישורי הרשמה מ-1.10. בלי יעד: אין החלטה שתלויה במספר הזה.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const mo=C.W&&C.W.money,v=mo?mo.subscribers:null,s=v==null?"nodata":"ref";
  return {s,v,big:n(v),unit:v!=null?"נרשמים":"",gl:"",gp:0,lines:["עד 7.11 טופס המגזין דחה כל כתובת עם האות s, לכן ההרשמות לפני 7.11 נמוכות מהאמת","הרשמת הבדיקה של 7.11 לא נספרת"],win:"מ-1.10",foot:"גוגל אנליטיקס"}}};
REG.leads={name:"פניות עסקיות",dept:"strategy",def:"כמה פניות עסקיות הגיעו מהאתר מאז 1.10. לפניות אין יעד עד שמתחילים למכור.",how:"גוגל אנליטיקס, טפסים שנשלחו מדף העסקים מ-1.10.",src:"גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const mo=C.W&&C.W.money,v=mo?mo.leads:null;return {s:v==null?"nodata":"ref",v,tt:"אין יעד",big:n(v),unit:v!=null?"פניות":"",lines:["אין יעד עד שמתחילים למכור","4 פניות הבדיקה של 7.11 לא נספרות"],win:"מ-1.10",foot:"גוגל אנליטיקס"}}};
REG.installedNow={name:"מותקנת עכשיו",dept:"strategy",def:"על כמה מכשירים בישראל האפליקציה מותקנת עכשיו (הערכה).",how:"Google Play מוסר את מספר המכשירים ביום האחרון שדוחותיו הגיעו; מאז נוספות ההתקנות החדשות פחות ההסרות לפי גוגל אנליטיקס.",src:"Google Play, גוגל אנליטיקס",owner:"אסטרטגיה",
 calc(C){const v=C.inst;return {s:v==null?"nodata":"ref",at:C.PS&&C.PS.at?hm(C.PS.at):"",v,big:v==null?"-":(C.instMin?"לפחות ":"בערך ")+n(v),unit:v!=null?"מכשירים":"",lines:[C.instHow||"אין נתון","כולל הטלפונים שלך ושל הבודקים"],win:"עכשיו",foot:"הערכה"}}};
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
 const L=P.filter(o=>{const k=days(o.d);return k>=-1&&k<=14&&(o.src==="auto"||k===0||!past(o))});
 const dl=d=>{const k=days(d),x=new Date(d+"T12:00:00Z");return k===0?"היום":k===1?"מחר":k===-1?"אתמול":"יום "+DN[x.getUTCDay()]+" "+x.getUTCDate()+"."+(x.getUTCMonth()+1)};
 const right=o=>{if(o.src==="cowork")return '<small>רץ במחשב שלך</small>';if(o.src==="mag")return '<small>אוטומטי</small>';
  const parts=o.ch.map(c=>{const s=(o.st||{})[c]||"planned",lab=s==="planned"?(past(o)?pend(o):["מתוזמן",""]):STL[s]||["",""],nm=o.link&&o.link[c]?'<a href="'+esc(o.link[c])+'" target="_blank" rel="noopener">'+CH[c]+"</a>":(CH[c]||c);
   return {s:lab[0],c:lab[1],nm}});
  const same=parts.every(x=>x.s===parts[0].s),col=c=>c?' style="color:var(--'+c+')"':"";
  return same?'<small'+col(parts[0].c)+'>'+parts[0].s+(parts.some(x=>/<a /.test(x.nm))?": "+parts.map(x=>x.nm).join(" · "):"")+"</small>":parts.map(x=>'<small'+col(x.c)+'>'+x.nm+": "+x.s+"</small>").join(" ")};
 const row=o=>'<li><span><b>'+esc(o.t)+"</b> "+(o.src==="auto"?esc(o.ch.map(c=>CH[c]||c).join(" ו"))+" · ":"")+esc(o.what)+"</span><span>"+right(o)+"</span></li>";
 const grp=A=>{let h="",cur="";A.forEach(o=>{if(o.d!==cur){if(cur)h+="</ul>";cur=o.d;h+='<p class="note" style="margin:10px 0 2px"><b>'+dl(o.d)+'</b></p><ul class="kv">'}h+=row(o)});return h+(cur?"</ul>":"")};
 const near=L.filter(o=>days(o.d)<7),far=L.filter(o=>days(o.d)>=7),ahead=L.filter(o=>!past(o)&&days(o.d)<7).length;
 // collapsed (a button on the card, kept in this browser): only what went wrong or is late, and the next post
 const bad=o=>o.src==="auto"&&past(o)&&o.ch.some(c=>((o.st||{})[c]||"planned")!=="done"),nx=L.find(o=>!past(o)),sh=L.filter(o=>bad(o)||o===nx);
 const cd=C.d.cal||{},fr=cd.qAt?"המצב של כל פוסט נבדק מול תור הפרסום ב-"+hm(cd.qAt)+".":cd.at?"המצב של הפוסטים מהעדכון של "+dm(cd.at.slice(0,10))+" "+hm(cd.at)+".":"";
 const none=note(C.d.cal?"אין פרסומים מתוזמנים בשבועיים הקרובים.":"לוח הפרסומים לא הגיע עכשיו."),short=!L.length?none:grp(sh)+(L.length-sh.length===1?note("ועוד פרסום אחד בשבועיים הקרובים."):L.length>sh.length?note("ועוד "+n(L.length-sh.length)+" פרסומים בשבועיים הקרובים."):"");
 const html=!L.length?none:grp(near)+(far.length?'<details><summary class="note" style="cursor:pointer">אחר כך ('+n(far.length)+')</summary>'+grp(far)+"</details>":"")
  +'<p class="note">פייסבוק ואינסטגרם יוצאים מתור הפרסום האוטומטי, המגזין לפי התזמון שלו, וקבוצות הפייסבוק והטיקטוק ממשימות Cowork במחשב שלך.</p>';
 const prob=o=>{if(o.src!=="auto"||!past(o))return "";let r="";o.ch.forEach(c=>{const st=(o.st||{})[c]||"planned",x=st==="planned"?pend(o)[1]:(STL[st]||["",""])[1];if(x==="bad")r="bad";else if(x==="warn"&&r!=="bad")r="warn"});return r};
 return {html,short,fr,sum:ahead?n(ahead)+" ב-7 הימים הקרובים":C.d.cal?"שום דבר ב-7 הימים הקרובים":"",nx,ahead,dl,CH,nbad:L.filter(o=>prob(o)==="bad").length,nlate:L.filter(o=>prob(o)==="warn").length}}
let pubC=!/^\/live\/v2\/?$/.test(location.pathname);try{const v=localStorage.getItem("lv-pubs-c");if(v)pubC=v==="1"}catch(e){}   // folded by default since 20.11 (the layout of that day), as the viewer left it after
const pubCard=C=>{const B=pubBoard(C);return '<section class="card" id="pubs"><div class="ch"><h2>לוח פרסומים</h2><span class="pch"><small>'+esc(B.sum)+'</small><button type="button" class="btn sec pcb" data-pubc aria-expanded="'+(pubC?"false":"true")+'">'+(pubC?"להציג הכול":"לצמצם")+"</button></span></div>"+(pubC?B.short:B.html)+(B.fr?'<p class="note">'+esc(B.fr)+"</p>":"")+"</section>"};
// live goals (CEO spec 5.11.2026): the Worker sends d.goals (the engine's view); the plan's targets stay for the weeks before its first Sunday
const LGK={weekly_checks:"checks",installs_week:"installs",google_clicks_week:"google",share_per_100:"share",failures_pct:"fail"},OLDK={checks:"weekly_checks",installs:"installs_week",google:"google_clicks_week",share:"share_per_100",fail:"failures_pct"};
const LGR={checks:"checks",installs:"installs",shares:"share",google:"google",health:"fail",crashes:"crash",rating:"rating",slow:"slow",return7:"ret7x",d1:"d1",save1:"save1"},BANDN={cons:"הזהיר",base:"הבסיס",opt:"הגבוה"};
const sunOf=d=>addD(d,-new Date(d+"T12:00:00Z").getUTCDay());
const xT=x=>x==null||!isFinite(x)?"-":Math.abs(x-1)<.05?"אין הבדל":"פי "+(Math.round(x*100)/100).toLocaleString("en-US");
// how many times more often the savers came back in one window, with the 90% range of that ratio; a range that holds 1 proves no difference
const retX=o=>{if(!o||!o.s||!o.s.n||!o.ns||!o.ns.n||!o.s.back||!o.ns.back)return null;const s=o.s,r=o.ns,x=s.back/s.n/(r.back/r.n),e=1.645*Math.sqrt(1/s.back-1/s.n+1/r.back-1/r.n);return {x,lo:x*Math.exp(-e),hi:x*Math.exp(e)}};
const retR=q=>q?"בין "+q.lo.toFixed(2)+" ל-"+q.hi.toFixed(2):"";
const gF=(u,x)=>x==null||!isFinite(x)?"-":u==="pct"?n1(x)+"%":u==="per100"?(Math.round(x*100)/100).toLocaleString("en-US"):u==="x"?xT(x):u==="s"?n1(x)+" שנ'":u==="stars"?(Math.round(x*100)/100).toFixed(2):n(x);
const lgItem=(C,k)=>C.LG&&C.LG.items?C.LG.items.find(i=>i.k===k)||null:null;
// a tile's target: the live goal of that day's week once live goals exist for it, otherwise the plan's (as before)
const NOGOAL={installs_week:1,google_clicks_week:1,share_per_100:1};   // watched without a goal (the engine's "watch"), also when its state did not arrive
const twAt=(i,sw)=>{const x=(i.hist||[]).find(q=>q[0]===sw);return i.tw&&i.tw[sw]!=null?i.tw[sw]:x?x[2]:null};
const roadAt=(i,day)=>{const sw=sunOf(day),t1=twAt(i,sw),t0=twAt(i,addD(sw,-7));return t1==null?null:t0?t0*Math.pow(t1/t0,(between(sw,day)+1)/7):t1};
function tgoal(C,key,day,r){if(NOGOAL[key])return null;const L=C.LG,i=L&&L.last?lgItem(C,LGK[key]):null;
 if(i&&day&&day>=L.start){if(i.t==="growth"){const t=roadAt(i,day);return t!=null?[t*.9,t,t*1.1]:null}
  if(i.t==="ratio"&&i.T!=null)return [i.T*.75,i.T,i.T*1.25];else if(i.t==="health"&&i.now!=null)return [i.bad!=null?i.bad:i.now,i.now,i.now*.75]}
 return L||key==="failures_pct"?goal(key,day,r):null}   // without the goals' own copy there is no goal, not the old yearly table's
// "למה היעד הזה": the week judged, the noise, the recipe with its numbers, where the bar comes from, the last changes and the last weeks
const lgChip=i=>chip(i.s,i.road?({ok:"עומד ביעד",warn:"קצת מתחת ליעד",bad:"מתחת ליעד"})[i.s]:i.t==="health"?({ok:"תקין",warn:"חורג מהרף",bad:"לא עומד ברף"})[i.s]:i.t==="line"?({ok:"מעל קו ההחלטה",warn:"קרוב לקו ההחלטה",bad:"מתחת לקו ההחלטה"})[i.s]:"");
const lgWin=i=>i.wk?[addD(i.wk,i.pooled?-21:0),addD(i.wk,6)]:null;   // a number of too few cases is counted over the four weeks that end in the judged one
function lgWhy(C,i){const L=C.LG,f=x=>gF(i.u,x),li=[],wl=i.road&&C.end&&C.end>=L.start?roadAt(i,C.end):null;
 if(i.wk)li.push("<li><span>"+(i.pooled?"4 השבועות "+(i.watch?"שנמדדו":"שנשפטו")+" יחד":"השבוע "+(i.watch?"שנמדד":"שנשפט")+", ראשון עד שבת")+(i.lag?", שבוע אחרי, כשהנתון שלם":"")+"<small>"+rng(lgWin(i))+"</small></span><b>"+f(i.v)+(i.tgt!=null?" מול "+f(i.tgt):"")+" "+(i.tgt==null&&i.s==="cal"?chip("cal","לא נשפט, לפני הקו הראשון"):lgChip(i))+"</b></li>");
 if(i.lo!=null)li.push(kv("המספר האמיתי כנראה בין",f(i.lo)+" ל-"+f(i.hi),i.pooled?"על 4 שבועות יחד, כי בשבוע אחד היו פחות מ-100":i.watch||i.road&&i.tgt==null?"שינוי בתוך הטווח הזה הוא תנודה רגילה":(i.road?"כשהיעד":i.t==="line"?"כשקו ההחלטה":"כשהרף")+" בתוך הטווח הצבע צהוב, לא אדום"));
 let r="";
 if(i.watch)r="בלי יעד: המספר נבחן מול הטווח הרגיל שלו.";
 else if(i.road&&i.road.over)r="היעד עלה בכל שבוע עד "+n(i.road.go)+", בשבוע "+gwT(L)+", והסתיים בו. עד שיוחלט מה הלאה, המספר נבחן מול הטווח הרגיל שלו.";
 else if(i.road&&i.a!=null)r="היעד התחיל ב-"+f(i.a)+", הרמה של 4 השבועות שלפני "+dm(i.aw?addD(i.aw,7):"2026-12-06")+", ועולה ב-"+n1(i.road.line!=null?i.road.line:i.rate)+"% בכל שבוע, עד "+n(i.road.end!=null?i.road.end:i.road.go)+" בשבוע "+gwT(L)+(i.road.end!=null&&i.road.end!==i.road.go?" ("+(L&&L.last&&L.mode!=="fixed"?"ב-"+dm(nxRe(L.last))+" הקו יצויר מחדש אל "+n(i.road.go)+", המספר שממשיכים איתו":"המספר שממשיכים איתו: "+n(i.road.go))+")":"")+". לשבוע שהתחיל ב-"+dm(sunOf(C.td))+" הוא "+f(i.now)+"."+(wl!=null&&Math.round(wl)!==Math.round(i.now)?i.aw&&addD(C.end,-6)<addD(i.aw,7)?" ל-7 הימים שבמסך ("+wkS(C)+") הוא "+f(wl)+", כי הם התחילו לפני שהקו צויר מחדש.":" הוא עולה קצת בכל יום, ולכן ל-7 הימים שבמסך ("+wkS(C)+") הוא "+f(wl)+".":"")+" מהרמה של 4 השבועות האחרונים צריך עכשיו לגדול ב-"+n1(i.road.need)+"% בכל שבוע. "+(gFix(C)?"היעד קבוע, ולכן הוא לא יחושב מחדש בתחילת החודש.":L&&L.gw&&L.last&&nxRe(L.last)>L.gw?"זה הקו האחרון לפני ההכרעה.":"בתחילת כל חודש היעד מחושב מחדש מהרמה שלנו אז; ההכרעה עצמה לא זזה.");
 else if(i.t==="growth"&&i.a!=null)r="עוגן "+f(i.a)+": "+esc(i.why)+(i.aws?" ("+i.aws.map(x=>dm(x[0])+": "+f(x[1])).join(", ")+")":"")+". שיפוע "+n1(i.rate)+"% בשבוע"+(i.fix?" עד 31.3, לבקשתך מ-19.11":", מהתרחיש "+(BANDN[i.b]||"")+" של התוכנית")+(i.nb?"; מהחודש הבא הוא עולה לתרחיש הגבוה":"")+". היעד לשבוע הזה: "+f(i.now)+".";
 else if(i.t==="ratio"&&i.T!=null)r="יעד החודש "+f(i.T)+": "+esc(i.why)+". הנוכחי "+f(i.cur)+(i.best!=null?", השיא שהוחזק "+f(i.best):"")+(i.bench!=null?", הרף "+f(i.bench):"")+".";
 else if(i.t==="line")r="קו החלטה קבוע: "+f(i.now)+".";
 else if(i.t==="health")r="קו האזהרה "+f(i.now)+(i.bad!=null&&i.bad!==i.now?", הרף "+f(i.bad):"")+(i.need?". ועוד "+n(i.need)+" דירוגים עד 31.3: עכשיו "+(i.c!=null?n(i.c):"-")+(i.pace!=null?", ובקו ישר מההשקה צריך כבר "+n(i.pace)+". דירוג טוב מתחת לקו הזה צהוב":"")+".":". הרף קבוע: הוא לא מתהדק ולא מתרופף לבד.");
 else if(i.t==="track")r="מעקב בלי יעד.";
 else r="היעד ייקבע כשיהיו 2 שבועות שלמים של נתונים.";
 const lg=((L&&L.log)||[]).filter(x=>x.k===i.k).slice(0,3);
 return '<div class="lgw"><ul class="kv">'+li.join("")+"</ul>"+(i.dep?"<p class='note'>"+esc(i.dep)+".</p>":"")+"<p class='help'>"+r+(i.watch||i.road||i.t==="track"?" ":" מקור הרף: ")+esc(i.src)+". אחראי: "+esc(i.owner)+".</p>"
  +(i.red&&(!i.road||(i.hist||[]).filter(x=>x[0]>="2026-12-06").length>=4)?"<p class='note' style='color:var(--bad)'>3 מתוך 4 השבועות האחרונים "+(i.road?"מתחת ליעד":"באדום")+": השרשור של "+esc(i.owner)+" מתבקש לבדוק "+(i.road?"מה משנים בתוכנית":"מה גורם לזה")+".</p>":"")
  +(lg.length?'<ul class="kv">'+lg.map(x=>"<li><span>"+esc(x.txt)+"</span><b>"+dm(x.at)+"</b></li>").join("")+"</ul>":"")
  +(i.hist&&i.hist.length>1?'<p class="note">השבועות האחרונים: '+i.hist.map(h=>dm(h[0])+": "+f(h[1])+(h[2]!=null?" מול "+f(h[2])+" "+(ST[h[3]]||["",""])[1]:"")).join(" · ")+"</p>":"")+"</div>"}
// the log of the goals from 1.12 on, when one weekly goal was left; what came before told of goals that ended
const gwT=L=>L&&L.gw?"שההכרעה קוראת, "+rng([L.gw,addD(L.gw,6)]):"שלפני "+(L&&L.gate?dm(L.gate):"31.3");   // "the week ...": the last whole one before the decision
const nxRe=d=>{do d=addD(d,7);while(Number(d.slice(8))>7);return d};   // the next first Sunday of a month after the last judged one: the line is drawn again there
const gFix=C=>{const a=(C.acts||{})["goals-mode"];return a?/קבוע/.test(a.c):!!C.LG&&C.LG.mode==="fixed"};   // the owner's button «לקבע את היעד»: his tap counts before the engine's next run
const LOG=L=>(L.log||[]).filter(x=>x.at>="2026-12-01");
function fcT(C,dt){const L=C.LG||{},fc=(L.fc||{}).checks,g=(L.gl||{}).checks,sg=x=>'<bdi dir="ltr">'+(x>0?"+":x<0?"−":"")+n1(Math.abs(x))+"%</bdi>";if(!g||L.gw&&C.td>addD(L.gw,6))return "";
 if(!fc)return "לאן זה מוביל עד "+dt+": אפשר יהיה לומר אחרי 4 שבועות שלמים.";
 if(fc.xl!=null&&fc.xl<g.turn&&fc.xh>=g.go)return "לאן זה מוביל עד "+dt+": מוקדם לומר. ב-4 השבועות האחרונים הממוצע הוא "+chgN(fc.pace)+" בשבוע, אבל המספרים קופצים כל כך שהקצב האמיתי יכול להיות כל דבר בין "+chgN(fc.lo)+" לבין "+chgN(fc.hi)+" בשבוע.";
 return "אם הקצב של 4 השבועות האחרונים יימשך ("+sg(fc.pace)+" בשבוע), בשבוע שלפני "+dt+" יהיו כ-"+n(fc.x)+" בדיקות: "+(fc.x>=g.go?"מספיק כדי להמשיך":fc.x<g.turn?"מתחת למספר שמשנים בו כיוון":"בין שני הקווים")+". זו הארכה של הקצב הנוכחי, לא תחזית."}
function goalsMethod(C){const L=C.LG,GN=k=>{const i=lgItem(C,k);return i?i.name:""};let h='<section class="card" id="goals"><div class="ch"><h2>איפה יש יעד, ולמה</h2>';
 if(!L||!L.last)return h+"</div>"+note("היעדים עוד לא חושבו.")+(L&&L.err?'<p class="note" title="'+esc(L.err)+'">הריצה האחרונה לא הצליחה, והיא תנסה שוב בעוד חצי שעה.</p>':"")+"</section>";
 h+="<small>"+esc((L.mode==="fixed"?"קבועים · ":"")+"נשפטו לאחרונה ב-"+dm(L.last))+"</small></div>";
 if(L.err)h+=note("החישוב של השבוע עוד לא הצליח, והוא ינסה שוב בעוד חצי שעה. עד אז מוצג השבוע הקודם.");
 const dt=L.gate?dm(L.gate):"31.3",ck=lgItem(C,"checks"),rd=ck&&ck.road,g=(L.gl||{}).checks;
 h+='<p class="note"><b>הכלל:</b> מספר מקבל יעד רק כשמחליטים לפיו, כשמי שאחראי עליו יכול להזיז אותו בתוך השבוע, וכשיש בשבוע מספיק מקרים כדי להבדיל בין שינוי אמיתי לרעש. יעד על מספר שלא עומד בזה נצבע באדום שבוע אחרי שבוע ולא מלמד דבר.</p>';
 h+='<ul class="kv">'+kv("יעד: הדרך ל-"+dt,"3 תנאים","בדיקות רכב בשבוע, מקור הכנסה פעיל אחד, ו-60 דירוגים ב-4.5 ומעלה. לפיהם "+(L.gate&&C.td>L.gate?"החליטו":"מחליטים")+" אם ממשיכים")
  +kv("יעד שבועי: בדיקות רכב",rd&&C.end&&C.nsTarget(C.end)!=null?"השבוע "+n(C.nsTarget(C.end)):"-",rd&&rd.over?"הסתיים בשבוע "+gwT(L):"עולה בכל שבוע, מהרמה שלנו בתחילת החודש ל-"+(g?n(g.go):"המספר שממשיכים איתו")+" בשבוע "+gwT(L))
  +kv("רף, לא יעד: תקינות השירות","קבוע","בדיקות שנכשלו, קריסות ובדיקות איטיות. הרף מגיע מ-Google Play או מהכלל שלנו, והוא לא מתהדק לבד. חוצים אותו או לא")
  +kv("כלל החלטה: שאלות פתוחות","לפי תאריך","רכב שמור מחזיר אנשים? איפה נשבר השיתוף? לכל שאלה כלל משלה, בכרטיס המקווקו שלה")
  +kv("בלי יעד: כל השאר","מול הטווח הרגיל","כניסות, התקנות, חזרה למחרת, שמירת רכב, שיתופים, כניסות מגוגל. מושווים לשבועות הקודמים שלהם, וצבע מופיע רק כשהשינוי חורג מהתנודה הרגילה")+"</ul>";
 const ft=g?fcT(C,dt):"";if(ft)h+=note(ft);
 const wt=(L.items||[]).filter(i=>i.watch||i.t==="track");
 if(wt.length)h+='<details><summary class="note" style="cursor:pointer">למה אין יעד, מספר אחר מספר ('+n(wt.length)+')</summary><ul class="kv">'+wt.map(i=>"<li><span>"+esc(i.name)+"<small>"+esc(i.src)+"</small></span><b>"+esc(i.owner)+"</b></li>").join("")+"</ul></details>";
 h+='<details><summary class="note" style="cursor:pointer">מה השתנה ביעדים ('+n(LOG(L).length)+')</summary><ul class="kv">'+LOG(L).map(x=>"<li><span>"+esc(x.txt)+(x.k?"<small>"+esc(GN(x.k))+"</small>":"")+"</span><b>"+dm(x.at)+"</b></li>").join("")+"</ul></details>";
 const fx=gFix(C);
 if(!(rd&&rd.over))h+='<div class="btns gsw" style="display:flex;gap:8px">'+(fx?'<button type="button" class="btn sec" data-act="goals-mode" data-c="חיים">להחזיר את היעד להתעדכן כל חודש</button><small class="note">היעד קבוע: הוא לא מחושב מחדש בתחילת החודש, וההשוואה אליו ממשיכה.</small>':'<button type="button" class="btn sec" data-act="goals-mode" data-c="קבועים">לקבע את היעד</button><small class="note">משאיר את היעד לבדיקות כמו שהוא עכשיו, גם בתחילת החודש הבא. כל שינוי נרשם ביומן.</small>')+"</div>";
 return h+'<p class="note">המקורות: מחקר קביעת היעדים של Locke ו-Latham (יעד עוזר כשהדרך להזיז את המספר ידועה; כשהיא לא ידועה, עדיף לשאול שאלה), Wheeler על הבחנה בין שינוי אמיתי לרעש, Paul Graham על קצב שבועי אחד לחברה צעירה, והרפים של Google Play ושל Core Web Vitals.</p></section>'}
function todo(C,scope,lim){const d=C.d,Cl=d.cal,td=C.td,DN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"],days=x=>Math.round((Date.parse(x+"T12:00:00Z")-Date.parse(td+"T12:00:00Z"))/864e5);
 const when=o=>{if(!o.d)return "אפשר כבר עכשיו";const x=new Date(o.d+"T12:00:00Z"),k=days(o.d),s=x.getUTCDate()+"."+(x.getUTCMonth()+1);return (k===0?"היום":k===1?"מחר":k<0?"מ-"+s:"יום "+DN[x.getUTCDay()]+" "+s)+(o.t?" ב-"+o.t:"")};
 const gcal=o=>{const st=o.d.replace(/-/g,"")+(o.t?"T"+o.t.replace(":","")+"00":""),en=o.t?(()=>{const m=+o.t.slice(0,2)*60+ +o.t.slice(3)+30;return o.d.replace(/-/g,"")+"T"+String(Math.floor(m/60)%24).padStart(2,"0")+String(m%60).padStart(2,"0")+"00"})():addD(o.d,1).replace(/-/g,"");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("לוחית: "+o.what)+"&dates="+st+"/"+en+"&ctz=Asia/Jerusalem&details="+encodeURIComponent((o.ask?o.ask+" ":"")+"https://luchit.app/live")};
 const all=Cl?[...(Cl.open||[]),...dated(C)]:[],me1=all.filter(o=>o.me&&o.id&&!C.done[o.id]&&inScope(ownerDept(o.owner),scope)).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1),mine=me1.filter(o=>!o.d||days(o.d)<=7),later=me1.filter(o=>o.d&&days(o.d)>7);
 const gps=C.LG&&C.LG.props?C.LG.props.map(p=>{const i=lgItem(C,p.k);return {id:p.id,gp:1,owner:i?i.owner:"",what:"להוריד את היעד של «"+esc(p.name)+"» מ-"+gF(p.u,i&&i.now!=null?i.now:p.from)+" ל-"+gF(p.u,i&&i.now!=null&&p.from?i.now*p.to/p.from:p.to)+"?",ask:esc(p.why)+". «מאשר» מוריד אותו, «להשאיר» משאיר כמו שהוא. כל תשובה נרשמת ביומן היעדים.",opts:["מאשר","להשאיר"]}}).filter(o=>inScope(ownerDept(o.owner),scope)):[];
 const dec=gps.concat(mine.filter(o=>o.ask)),tasks=mine.filter(o=>!o.ask),soon=mine.filter(o=>!o.d||days(o.d)<=7),fin=all.filter(o=>o.id&&C.done[o.id]&&inScope(ownerDept(o.owner),scope));
 const att=[];   // a number below target shows in the scoreboard, not here (live-58)
 const al=[];    // alerts show with their department
 const own=o=>o.owner?' <span>· '+esc(o.owner)+"</span>":"";
 const li=[];
 dec.forEach(o=>{const a=C.acts[o.id],opts=Array.isArray(o.opts)&&o.opts.length?o.opts:["מאשר","לא עכשיו"];
  li.push('<li class="dec"><div class="tag"><b>להחלטה</b><span>'+when(o)+'</span>'+own(o)+'</div><div class="what">'+esc(o.what)+'</div><small>'+esc(o.ask)+'</small><div class="btns">'+(a?'<button type="button" class="btn done" disabled>✓ '+esc(a.c)+'</button><small>נרשם '+hm(a.at)+'</small><button type="button" class="btn sec" data-unact="'+o.id+'">ביטול</button>':opts.map((x,i)=>'<button type="button" class="btn sec" data-act="'+o.id+'" data-c="'+esc(x)+'">'+esc(x)+'</button>').join("")+(o.gp?"":'<button type="button" class="btn sec" data-done="'+o.id+'">✓ בוצע</button>'))+(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+'</div></li>')});
 tasks.forEach(o=>li.push('<li><div class="tag"><b>משימה</b><span'+(o.d&&days(o.d)<=1?' style="color:var(--bad);font-weight:700"':"")+'>'+when(o)+'</span>'+own(o)+'</div><div class="what">'+esc(o.what)+'</div><div class="btns"><button type="button" class="btn" data-done="'+o.id+'">✓ בוצע</button>'+(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+'</div></li>'));
 att.forEach(x=>li.push('<li><div class="tag"><b class="fix">מספר</b>'+chip(x.s,x.w||(x.s==="warn"?"מעט מתחת ליעד":""))+'</div><div class="what">'+esc(x.text)+'</div><div class="btns"><a href="'+href({m:x.key})+'" data-m="'+x.key+'">לפירוט</a></div></li>'));
 al.slice(0,4).forEach(f=>li.push('<li><div class="tag"><b class="fix">התראה</b><span>'+hm(f.t)+'</span><span>· '+esc(FK[f.k]||f.k)+'</span></div><div class="what" style="font-weight:400">'+esc(String(f.x||"").replace(/\s*פירוט:[\s\S]*$/,""))+(f.u&&/^https:\/\//.test(f.u)?' <a href="'+esc(f.u)+'" target="_blank" rel="noopener">קישור</a>':"")+'</div></li>'));
 const k=dec.length+tasks.length+att.length+al.length,sum=!Cl?"היומן לא הגיע עכשיו":k?(dec.length?n(dec.length)+" להחלטה, ":"")+(tasks.length?n(tasks.length)+" משימות, ":"")+(att.length?n(att.length)+" מספרים לתשומת לב, ":"")+(al.length?n(al.length)+" התראות":""):(later.length?"שום דבר לא מחכה השבוע":"שום דבר לא מחכה");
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
 const AP=[["פתחו את האפליקציה",SV.session_start||null,SP.session_start||null],["בדקו רכב",SV.car_lookup||null,SP.car_lookup||null],["שמרו רכב",W.savers?SV.car_save||0:null,W.saversP?SP.car_save||0:null]];
 const pcf=(a,b)=>a==null||!b?"":a>b?"פי "+n1(a/b):Math.round(a/b*100)+"%";
 const fun=(t,R,col)=>{const mx=Math.max(1,...R.map(r=>Math.max(r[1]||0,r[2]||0)));return '<div class="fun"><h4>'+t+"</h4>"+R.map((r,i)=>'<div class="fr"><span>'+r[0]+'</span><div class="bb"><i style="width:'+(r[1]?Math.max(1,r[1]/mx*100):0)+'%;--c:'+col+'" title="השבוע: '+n(r[1])+'"></i>'+(r[2]?'<i class="p" style="left:auto;right:'+Math.max(1,r[2]/mx*100)+'%" title="שבוע קודם: '+n(r[2])+'"></i>':"")+'</div><b>'+n(r[1])+'</b><span class="pc" title="מהשלב הקודם">'+(i?pcf(r[1],R[i-1][1]):"")+"</span></div>").join("")+"</div>"};
 return '<div class="g2">'+fun("באתר",Sx,"var(--site)")+fun("באפליקציה, מכשירים",AP,"var(--app)")+'</div><p class="note">האחוז הוא מהשלב הקודם; הסימון האפור הוא השבוע הקודם. '+rng(W.W)+"."+(AS&&AS[0].site!=null?" «התקינו מהאתר»: פתיחה ראשונה של האפליקציה אחרי לחיצה על כפתור של האתר שמוביל ל-Google Play.":"")+"</p>"}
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
const dmet=(C,p)=>DEPTS[p].metrics;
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
 return '<div><span class="l"><b>'+esc(i.name)+"</b><small>"+[i.now!=null?(hi?"התנאי ל-31.3: "+f(i.now)+" ומעלה":"הרף: עד "+f(i.now)):"",i.need&&i.c!=null?n(i.c)+" מתוך "+n(i.need)+" דירוגים":"",i.dep?"תלוי בשינוי במוצר":"",i.wk?"שבוע "+rng([i.wk,addD(i.wk,6)]):""].filter(Boolean).join(" · ")+'</small></span><span class="r"><span class="v">'+f(i.v)+"</span>"+chip(i.s,({ok:"תקין",warn:"חורג מהרף",bad:"לא עומד ברף"})[i.s]||"")+"</span></div>"}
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

// ---- the numbers that did not arrive in this answer, by the names a person knows (the server's name of each report -> the thing it feeds)
const PART=[[/^ga4$/,"גוגל אנליטיקס"],[/^ga4 (week|events by day|history)$/,"המספרים של השבוע"],[/^ga4 failures$/,"הבדיקות שנכשלו"],[/^ga4 check durations$/,"משך הבדיקות"],[/^ga4 shared links$/,"הקישורים ששותפו"],
 [/^(ga4 app|ga4 app savers|app devices)$/,"המכשירים באפליקציה"],[/^ga4 save doors$/,"השמירות לפי כפתור"],[/^ga4 file door$/,"תיק הרכב"],[/^ga4 money$/,"ההרשמות"],[/^ga4 sources$/,"מקורות הכניסה לאתר"],[/^site week (sources|pages)$/,"הכניסות לפי Cloudflare"],
 [/^(ga4 return|ga4 return windows|installs cohort)$/,"החזרה לאפליקציה"],[/^(ga4 app sources|ga4 app campaign opens)$/,"מקורות ההתקנה"],[/^ga4 installs now$/,"ההערכה של מספר הטלפונים"],[/^ga4 alerts$/,"ההתראות לטלפון"],[/^where people leave$/,"איפה אנשים עוזבים"],
 [/^ga4 events$/,"הכשלים והקריסות של היום"],[/^(seo .*|seo|search console)$/,"חיפוש בגוגל"],[/^visits(Today|Yesterday)$/,"הכניסות לפי Cloudflare"],[/^(events|platforms|online|today|yesterday tally|hourly|minutes)$/,"הספירה החיה של היום"],[/^web errors$/,"תקלות באתר"],[/^(daily|weekly)$/,"המספרים של השבוע"]];
const partN=k=>{const p=PART.find(x=>x[0].test(k));return p?p[1]:"חלק מהמספרים"};
// what did not arrive: the reports that failed (errors), and the other sources, which say it by being empty
const PARTX=[["חיפוש בגוגל",d=>!d.seo],["איפה אנשים עוזבים",d=>!!d.weekly&&!d.weekly.leave],["החזרה לאפליקציה",d=>!!d.weekly&&!d.weekly.retWin],["יומן התקלות",d=>d.open===null],["לוח הבוטים",d=>!(d.metrics&&d.metrics.bots)],["היומן והפרסומים",d=>!d.cal],["השינויים האוטומטיים",d=>!d.auto],["היעדים",d=>!d.goals],
 ["ההתקנות מ-Google Play",d=>!(d.stats&&d.stats.ok),d=>d.stats&&d.stats.why],["הדירוגים מ-Google Play",d=>!(d.rating&&d.rating.ok),d=>d.rating&&d.rating.why],["הגרסאות ב-Play Console",d=>!(d.release&&d.release.ok),d=>d.release&&d.release.why]];
function miss(C){const d=C.d,e=d.errors||{},o={},put=(t,x)=>{if(!o[t]||TOUT.test(o[t]))o[t]=x||"-"};
 Object.keys(e).forEach(k=>{if(!/^visits(Today|Yesterday)$/.test(k))put(partN(k),e[k])});PARTX.forEach(p=>{if(p[1](d))put(p[0],p[2]?p[2](d):"")});return Object.entries(o)}
const missT=ms=>"לא התקבלו עכשיו: "+ms.slice(0,3).map(x=>x[0]).join(", ")+(ms.length>3?" ועוד "+n(ms.length-3):"")+". מה שחסר מסומן ב-«-», וננסה שוב בדקות הקרובות.";
// which screens of a station lose something when a report fails, by the server's name of the report (two reports can feed one part): w, t, m = the week,
// today, the month. The service station has a list of its own, so it is not here
const MSR=[[/^(ga4|weekly|daily)$/,"visit:wtm check:wtm inst:wtm ret:wtm share:wtm money:wtm"],[/^ga4 week$/,"visit:wm check:wm share:wm money:wtm"],[/^ga4 history$/,"visit:wm check:wm inst:wm share:wm money:wtm"],[/^ga4 events by day$/,"check:w"],
 [/^ga4 shared links$/,"share:w visit:w"],[/^ga4 app$/,"inst:wm"],[/^ga4 app savers$/,"check:w inst:w ret:wm"],[/^ga4 save doors$/,"ret:wm"],[/^ga4 file door$/,"ret:w"],[/^ga4 money$/,"money:wtm"],[/^ga4 sources$/,"visit:wm check:w"],[/^site week (sources|pages)$/,"visit:w"],
 [/^ga4 return( windows)?$/,"ret:wm"],[/^ga4 app sources$/,"visit:w inst:w check:w"],[/^ga4 installs now$/,"inst:wm"],[/^ga4 alerts$/,"ret:wm"],[/^(events|online|hourly|today|yesterday tally)$/,"visit:t check:t inst:t share:t"],[/^(seo|search console)/,"visit:wm"]],
 MSX={"חיפוש בגוגל":"visit:wm","החזרה לאפליקציה":"ret:w","היעדים":"check:w ret:wtm money:wtm","ההתקנות מ-Google Play":"inst:wm"};
function missSt(C,g){const w=TD()?"t":MO()?"m":"w",d=C.d,e=d.errors||{},o={},at=l=>(l||"").split(" ").some(x=>{const y=x.split(":");return y[0]===g&&y[1].includes(w)});
 Object.keys(e).forEach(k=>{const r=MSR.find(x=>x[0].test(k));if(r&&at(r[1]))o[partN(k)]=e[k]});PARTX.forEach(q=>{if(!o[q[0]]&&at(MSX[q[0]])&&q[1](d))o[q[0]]=q[2]&&q[2](d)||"-"});return Object.entries(o)}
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
 const top=R.filter(x=>x.k!=="rest"&&(down?x.d<0:x.d>0)).sort((x,y)=>down?x.d-y.d:y.d-x.d).slice(0,2),sum=top.reduce((s,x)=>s+x.d,0);if(!top.length)return "";
 const part=x=>x.nm[1]+" ("+n(Math.abs(x.d))+(down?" פחות":" יותר")+")",most=Math.abs(sum)*2>=Math.abs(tot);
 return most?"רוב "+(down?"הירידה":"העלייה")+" באה "+top.map(part).join(" ו")+".":(down?"הירידה":"העלייה")+" הגדולה ביותר באה "+part(top[0])+"."}
// the first lines: what moved most this week and why (the service first when it fails)
function lead(C){const h=M(C,"health"),q0=C.ev?C.ge(C.E0,"car_lookup"):0,q1=C.ev?C.ge(C.E1,"car_lookup"):0,a=w5(C,"check")||(q0&&q1?[{v:q1},{v:q0}]:null);   // without the history: this week and the one before
 if(h&&h.s==="bad")return {t:"השירות לא עובד כמו שצריך.",w:"רק "+h.big+" מהבדיקות קיבלו תשובה"+(h.tt?", "+esc(h.tt.replace(/ ומעלה$/,"")):"")+"."};
 if(!a)return {t:C.ev?"עדיין אין מספיק שבועות כדי לראות כיוון.":"המספרים של השבוע לא הגיעו עכשיו.",w:""};
 const c=chg(a),cur=a[a.length-1].v,ORD=["","","שני","שלישי","רביעי","חמישי","שישי","שביעי","שמיני"];
 if(c==null)return {t:n(cur)+" בדיקות רכב השבוע.",w:""};
 const k=Math.abs(c),down=c<0,st=streak(a,down),mv=mvd(C,"check"),p0=C.ge(C.E0,"car_lookup",1),p1=C.ge(C.E1,"car_lookup",1),pd=p0&&p1?(p0-p1)/p1:null;
 const t=k<.05?"מספר הבדיקות כמעט לא השתנה השבוע.":(k<.1?"קצת ":"")+(down?"פחות":"יותר")+" בדיקות רכב"+(st>=2?", שבוע "+(ORD[st]||n(st))+" ברצף.":" משבוע שעבר.");
 const who=pd==null?"":" "+(Math.abs(pd)<.05?"מספר הבודקים כמעט לא השתנה":k>=.05?((pd<0)===down?"גם מספר הבודקים ":"מספר הבודקים דווקא ")+(pd<0?"ירד":"עלה"):"מספר הבודקים "+(pd<0?"ירד":"עלה"))+": "+n(p0)+", לעומת "+n(p1)+".";
 const w="<b>"+qpc(c)+"</b>"+(down?" פחות":" יותר")+" משבוע שעבר"+(mv&&!mv.big&&k>=.05?", עדיין בתוך התנודה הרגילה":"")+"."+(k>=.05?" "+cause(C,down):"")+who;
 return {t,w:w.replace(/ {2,}/g," ")}}
// the service and income lines: a dot for the worst of the station's numbers, and one sentence
function worst(C,g){const rs=[QS[g].key].concat(sIds(C,g)).map(i=>M(C,i)).filter(Boolean);return rs.find(r=>r.s==="bad")?"bad":rs.find(r=>r.s==="warn")?"warn":rs.find(r=>r.s==="ok")?"ok":"nt"}
// what waits for Dudu: his items from the board, the nearest first; an answered decision no longer waits
const hmAt=t=>new Date(t).toLocaleTimeString("en-GB",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit",hourCycle:"h23"}),hmIL=()=>hmAt(Date.now());
const dated=C=>(C.d.cal&&C.d.cal.items||[]).filter(o=>o.d>=(o.me?addD(C.td,-14):C.td)),due=(C,o)=>!o.d||o.d<C.td||(o.d===C.td&&(o.t?String(o.t).padStart(5,"0")<=hmIL():!!o.me));
function qmine(C){const Cl=C.d.cal,td=C.td;if(!Cl)return null;
 const gp=(C.LG&&C.LG.props||[]).filter(p=>!C.acts[p.id]).map(p=>({id:p.id,d:"",what:"להחליט על היעד של «"+p.name+"»"}));
 return gp.concat([...(Cl.open||[]),...dated(C)].filter(o=>o.me&&o.id&&!C.done[o.id]&&!C.acts[o.id]).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1))}
// a board date: with its year when it is ten months ahead or more ("7.1" of 2029 would be read as next month)
const dmB=(k,d)=>k>300?dmy(d):dm(d);
function whenL(C,o){if(!o.d)return "עכשיו";const k=between(C.td,o.d);if(k<0)return "מ-"+dm(o.d);return (k===0?"היום":k===1?"מחר":dmB(k,o.d))+(o.t?" "+o.t:"")}
const TD=()=>S.w==="today",MO=()=>S.w==="m28";
function qseg(){return '<div class="qseg" role="group" aria-label="איזו תקופה להציג">'+[["today","היום"],["week","השבוע"],["m28","חודש"],["rng","טווח"]].map(x=>'<a href="'+href({w:x[0]})+'" data-w="'+x[0]+'"'+(S.w===x[0]?' aria-current="true"':"")+">"+x[1]+"</a>").join("")+"</div>"}
const asOf=C=>C.d&&C.d.at?hm(C.d.at):"";
const tmo=(C,id)=>{const r=M(C,id);return r&&r.m28?r.m28:null};
const w28=C=>"28 ימים"+(mwin(C)?", "+mwin(C):""),wkL=C=>wkS(C)?"השבוע: "+wkS(C)+".":"";
const mwin=C=>C.W&&C.W.M?dm(C.W.M[0])+" עד "+dm(C.W.M[1]):"";
const w4=(C,g)=>{const a=w5(C,g);return a&&a.length>=4?a.slice(-4):null};
// the 28 days before, in words only: no colour and no goal. "" when the count by day does not reach that far, or when a new way of counting lies inside
const B28={check:["car_lookup",SITE_FROM],visit:["web_visit","2026-10-19"],inst:["first_open",""]};
const was28=(C,g)=>{const x=B28[g],e=C.end;if(!x||!e||(x[1]&&addD(e,-55)<x[1]))return "";const a=C.wsum(x[0],e,28),b=C.wsum(x[0],addD(e,-28),28);if(a==null||!b)return "";return (cntBig(a,b)?qpc((a-b)/b)+(a<b?" פחות":" יותר")+" מ-28 הימים שלפניהם":"קרוב ל-28 הימים שלפניהם")+" ("+n(b)+")"+(g==="visit"&&a<b&&vbrk(addD(e,-55),e)?", והספירה השתנתה ב-"+dm(VBRK):"")};
function leadM(C){const t=tmo(C,"checks"),a=w4(C,"check");if(!t)return {t:C.ev?"עדיין אין נתונים לחודש.":"המספרים של החודש לא הגיעו עכשיו.",w:""};
 let w=(was28(C,"check")?"<b>"+was28(C,"check")+"</b>. ":"")+(t.lines[0]?esc(t.lines[0])+".":"");
 if(a){const avg=a.reduce((x,o)=>x+o.v,0)/4,last=a[3].v,d=avg?(last-avg)/avg:0;
  w+=" בשבוע האחרון: <b>"+n(last)+"</b>, "+(Math.abs(d)<.05?"קרוב לממוצע השבועי של החודש":qpc(d)+(d<0?" פחות":" יותר")+" מהממוצע השבועי של החודש")+" ("+n(Math.round(avg))+")."}
 return {t:t.big+" בדיקות רכב ב-28 הימים האחרונים.",w}}
// the 31.3 gate has a money part too (Dudu 20.11): one live revenue line at the monthly amount he set; the amount is kept off this public page's code
const revSt=R=>R&&R.ils>0?n(R.ils)+" ₪ בחודש"+(R.y?" מתוך כ-"+n(R.y)+" ₪ (הערכה)":""):R?"עדיין אין מקור הכנסה פעיל":"עוד לא נרשם";
const qback='<a class="qback" href="?v=home" data-v="home">‹ חזרה</a>';
// v5 (Dudu 1.12.2026, "לבנות הכול"): every screen answers one question. Today is compared with yesterday at the same hour and carries no colour or goal;
// the week is coloured only when a change leaves its usual range; who is online now has its own card and screen; «מחכה לך» is what the threads really wait for.
const SVG=p=>'<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+p+"</svg>";
const ICN={visit:SVG('<circle cx="8" cy="8" r="6"/><path d="M2 8h12M8 2c2 2 2 10 0 12M8 2c-2 2-2 10 0 12"/>'),check:SVG('<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>'),
 inst:SVG('<path d="M8 2v8M4.5 6.5 8 10l3.5-3.5M3 13h10"/>'),ret:SVG('<path d="M13 8a5 5 0 1 1-1.5-3.6M13 2.5V5h-2.5"/>'),
 share:SVG('<circle cx="12" cy="3.5" r="1.8"/><circle cx="4" cy="8" r="1.8"/><circle cx="12" cy="12.5" r="1.8"/><path d="m5.6 7.1 4.8-2.7M5.6 8.9l4.8 2.7"/>'),
 health:SVG('<path d="M1.5 8.5h3l1.8-4 3.4 7 1.8-3H14.5"/>'),money:SVG('<path d="M3 14V2.5M3 3h8.5l-2 2.7 2 2.8H3"/>')};
const FLAG='<svg viewBox="0 0 18 13" aria-hidden="true"><rect width="18" height="13" rx="1.5" fill="#fff"/><rect y="2" width="18" height="1.6" fill="#1F4FB4"/><rect y="9.4" width="18" height="1.6" fill="#1F4FB4"/><path d="M9 4.2 11 7.6H7zM9 8.8 7 5.4h4z" fill="none" stroke="#1F4FB4" stroke-width=".8"/></svg>';
const SRCS={app:"האפליקציה",facebook:"פייסבוק",ai:"עוזרי AI",direct:"ישירות לאתר",google:"גוגל",whatsapp:"וואטסאפ",site:"דפים אחרים שלנו",share:"קישורים ששותפו",search:"מנועי חיפוש אחרים",instagram:"אינסטגרם",tiktok:"טיקטוק",youtube:"יוטיוב",linkedin:"לינקדאין",qr:"קוד QR",newsletter:"המיילים שלנו (מגזין וחתימה)",press:"כתבות",embed:"תיבת הבדיקה באתרים אחרים",dealer:"סוחרים",other:"אתרים אחרים",rest:"שאר המקורות"};
const sgn=d=>(d>0?"+":d<0?"−":"")+n(Math.abs(d)),sgn1=d=>(d>0?"+":d<0?"−":"")+f1(Math.abs(d)),sgb=d=>'<bdi dir="ltr">'+sgn(d)+"</bdi>";
// the board writes an owner as one word; the screen says in which thread the thing waits
const THR={"שיווק":"שיווק ותוכן","אסטרטגיה":"אסטרטגיה ועסקים","תפעול":"תפעול, בוטים ומייל","מוצר":"מוצר ושחרורים","מדידה":"מדידה ודשבורד LIVE","נתונים":"נתונים ואמינות","SEO":"SEO וחשיפה בגוגל","מנכ״ל":"מנכ״ל שכיר",'מנכ"ל':"מנכ״ל שכיר"},thr=o=>THR[o]||o;
const DAYN=["ראשון","שני","שלישי","רביעי","חמישי","שישי","שבת"];
const wkS=C=>C.W&&C.W.W?rng(C.W.W):"";
const num0=t=>{const x=parseInt(String(t==null?"":t).replace(/<[^>]+>/g,"").replace(/[^0-9]/g,""),10);return isFinite(x)?x:null};
// ---- today: Google Analytics hands today over a few hours late, each thing at the minute it happened; the live tally has it at the minute the report
// arrived, and a phone may report an hour or two later. So today is the larger of the two TOTALS. Until live-82 it was the sum of the larger hours: a
// late report stood in two hours, once in each count, and by the evening the number was up to a sixth too high (28.12.2026: two whole days and three
// readings, minute by minute against what Google had the day after; the larger total was at most 2% above it, and mostly a few percent under it)
const ild=ts=>{const t=new Date(ts);return isNaN(t)?String(ts).slice(0,10):t.toLocaleDateString("en-CA",{timeZone:"Asia/Jerusalem"})};
// up to when today is counted: the answer's own hour, or, when the live count stopped earlier, the later of its last minute and the last hour Google
// Analytics handed over
const asT=C=>{const d=C.d||{},x=asOf(C),r=d.rtToday,H=d.hourly&&d.hourly.day===C.td?d.hourly:null;if(!d.at||ild(d.at)!==C.td||(r?!(r.at<Date.parse(d.at)-12e4):!H))return x;
 const a=r?hm(new Date(r.at).toISOString()):"",b=H?String(H.last+1).padStart(2,"0")+":00":"",y=a>b?a:b;return y<x?y:x};
const hmN=C=>{if(!C.d||!C.d.at||ild(C.d.at)!==C.td)return [0,0];const p=asT(C).split(" ").pop().split(":");return [Number(p[0])||0,Number(p[1])||0]};
function tnow(C,k){const d=C.d,H=d.hourly&&d.hourly.day===C.td?d.hourly:null,g=H&&H.t&&H.t[k]?H.t[k].reduce((x,y)=>x+(y||0),0):null,f=k==="first_open"?C.instToday:C.sofar(k);return f==null?g:Math.max(f,g||0)}
// its hours, for the drawing: Google's own as far as it has processed, and what is left of the total over the hours after them, by the live tally
function hrsT(C,k){const d=C.d,H=d.hourly&&d.hourly.day===C.td?d.hourly:null,g=H&&H.t&&H.t[k],rh=d.rtToday&&d.rtToday.h&&d.rtToday.h[k],tN=tnow(C,k);if(!g&&!rh||tN==null)return null;
 const L=g?H.last:-1,a=[],w=[];for(let h=0;h<24;h++){a.push(h<=L?g[h]||0:0);w.push(h>=L&&rh?Math.max(0,(rh[h]||0)-a[h]):0)}
 const rest=Math.max(0,tN-a.reduce((x,y)=>x+y,0)),ws=w.reduce((x,y)=>x+y,0),nowh=hmN(C)[0];return a.map((v,h)=>v+(ws?rest*w[h]/ws:h===nowh?rest:0))}
// yesterday: hour by hour, up to the same time of day, and the whole day
function yst(C,k){const H=C.d.hourly;if(!H||H.day!==C.td||!H.y||!H.y[k]||!C.d.rtToday)return null;const y=H.y[k],t=hmN(C);let s=0;for(let h=0;h<t[0];h++)s+=y[h]||0;
 return {y,same:Math.round(s+(y[t[0]]||0)*t[1]/60),full:Math.max(y.reduce((x,v)=>x+(v||0),0),C.yfull(k)||0)}}
// today against yesterday as running totals: yesterday dashed, today solid as far as Google Analytics has processed, dotted from there to now
function cumH(C,k,tN,cls){const Y=yst(C,k),a=hrsT(C,k);if(!Y||!a||tN==null)return "";const t=hmN(C),nowH=Math.max(.05,t[0]+t[1]/60),last=Math.min(C.d.hourly.last,t[0]-1),W=600,Hh=100,cy=[0],ct=[0];
 Y.y.forEach((v,i)=>cy.push(cy[i]+(v||0)));for(let i=0;i<=last;i++)ct.push(Math.min(tN,ct[i]+a[i]));
 const mx=Math.max(cy[24],tN)*1.08||1,X=h=>(h/24*W).toFixed(1),Yv=v=>(Hh-4-v/mx*(Hh-12)).toFixed(1),py=cy.map((v,h)=>X(h)+","+Yv(v)).join(" "),pt=ct.map((v,h)=>X(h)+","+Yv(v)).join(" ");
 let run=ct[ct.length-1],pd=X(last+1)+","+Yv(run);for(let h=last+1;h<t[0];h++){run=Math.min(tN,run+a[h]);pd+=" "+X(h+1)+","+Yv(run)}pd+=" "+X(nowH)+","+Yv(tN);
 const dotP=(v,c,w1,w2)=>'<path style="stroke:var(--card);stroke-width:'+w1+';stroke-linecap:round" vector-effect="non-scaling-stroke" d="M'+X(nowH)+" "+Yv(v)+'h0"/><path style="stroke:var('+c+");stroke-width:"+w2+';stroke-linecap:round" vector-effect="non-scaling-stroke" d="M'+X(nowH)+" "+Yv(v)+'h0"/>';
 return '<div class="cum '+(cls||"")+'" dir="ltr"><svg viewBox="0 0 '+W+" "+Hh+'" preserveAspectRatio="none" role="img" aria-label="היום עד '+asT(C)+": "+n(tN)+". אתמול באותה שעה: "+n(Y.same)+". אתמול, יום שלם: "+n(Y.full)+'"><path class="ax" vector-effect="non-scaling-stroke" d="M0 '+(Hh-4)+"H"+W+'"/>'
  +'<polyline class="cy" vector-effect="non-scaling-stroke" points="'+py+'"/><polyline class="ct" vector-effect="non-scaling-stroke" points="'+pt+'"/><polyline class="cd" vector-effect="non-scaling-stroke" points="'+pd+'"/>'
  +dotP(Y.same,"--ink3",11,7)+dotP(tN,"--link",13,8.5)+'</svg><div class="mins-x"><span>00:00</span><span>06:00</span><span>12:00</span><span>18:00</span><span>24:00</span></div></div>'
  +'<div class="lg5"><span><i></i>היום</span><span><i class="d"></i>השעות האחרונות, לפי הספירה החיה</span><span><i class="y"></i>אתמול</span></div>'}
// who was on in each of the last 30 minutes: the app under the site, the oldest minute on the left
function minsH(C,cls){const a=C.d.mins;if(!a||!a.length)return "";const mx=Math.max.apply(null,a.map(x=>(x[0]||0)+(x[1]||0)).concat([2])),u=100/mx,pk=Math.max.apply(null,a.map(x=>(x[0]||0)+(x[1]||0)));
 return '<div class="mins '+(cls||"")+'" role="img" aria-label="מחוברים בכל דקה ב-30 הדקות האחרונות. הכי הרבה בדקה אחת: '+n(pk)+'">'+a.slice().reverse().map(o=>"<span>"+(o[0]?'<i style="height:'+(o[0]*u).toFixed(0)+'%"></i>':"")+(o[1]?'<i class="w" style="height:'+(o[1]*u).toFixed(0)+'%"></i>':"")+(o[0]||o[1]?"":'<i class="z"></i>')+"</span>").join("")+'</div><div class="mins-x"><span>לפני 30 דקות</span><span>עכשיו</span></div>'}
function liveCard(C){const o=C.d.online,k=o?(o.app||0)+(o.web||0):null,rows=[["car_lookup","בדיקות רכב"],["web_visit","כניסות לאתר"],["first_open","התקנות חדשות"]];
 return '<a class="d-card live" href="'+href({v:"live",g:null,m:null})+'" data-v="live"><h3><i class="pulse"></i>מחוברים עכשיו</h3><span class="n" data-onl="k">'+(o?n(k):"-")+'</span><span class="s"><b data-onl="app">'+n(o?o.app||0:null)+'</b> באפליקציה, <b data-onl="web">'+n(o?o.web||0:null)+"</b> באתר</span>"+minsH(C)
  +(C.d.events?'<span class="lv-ev"><span class="sub-h">ב-30 הדקות האחרונות</span>'+rows.map(r=>'<span class="r"><span>'+r[1]+"</span><b>"+n(C.rt(r[0]))+"</b></span>").join("")+"</span>":"")
  +'<span class="f">מי שהיה פעיל ב-5 הדקות האחרונות. מתעדכן כל חצי דקה.</span></a>'}
// ---- the week: a change is coloured only when it is larger than one and a half times the usual week-to-week move (the median of the earlier weeks' moves)
function usual(a){const d=[];for(let i=1;i<a.length-1;i++)d.push(Math.abs(a[i]-a[i-1]));d.sort((x,y)=>x-y);const k=d.length;return k<3?null:k%2?d[(k-1)/2]:(d[k/2-1]+d[k/2])/2}
function wser(C,g){const s=QS[g];if(!s.ser||!C.ENDS||!C.SR||!C.SR[s.ser])return null;const a=[];C.ENDS.forEach(e=>{const x=C.wsum(s.ser,e),p=s.per?C.wsum(s.per,e):1;if(p)a.push(s.per?x/p*100:x)});return a.length>1?a:null}
// did it move: more than one and a half times the usual week-to-week move; with too few weeks to know the usual, a tenth
function mvd(C,g){const a=wser(C,g);if(!a||C.end==null)return null;const v=a[a.length-1],p=a[a.length-2],c=v-p,u=usual(a),brk=g==="visit"&&c<0&&vbrk(addD(C.end,-13),C.end);return {v,p,c,brk,big:!brk&&(u!=null?Math.abs(c)>1.5*u:p?Math.abs(c/p)>=.1:c!==0)}}
function wchip(C,g){const m=mvd(C,g),r=M(C,QS[g].key);if(!m||!r||r.v==null)return "";
 return '<span class="chip '+(m.big?(m.c>0?"up":"dn"):"nt")+'">'+(QS[g].per?sgn1(m.c):sgn(m.c))+"</span>"+(m.big?"":'<span class="k-gn">'+(m.brk?"הספירה השתנתה":"בטווח הרגיל")+"</span>")}
// a station's goal this week: how far it got (more is better on every station of the path) and the goal in its own unit
function qgoal(r){if(!r||!r.tt||r.tt==="אין יעד"||r.v==null||r.s==="nodata"||r.big==="-")return null;const t=String(r.tt).split(" · ")[0],gv=r.tg||parseFloat(t.replace(/[^0-9.]/g,""))||null,p=r.gp!=null?r.gp:gv?r.v/gv:null;
 if(p==null||!isFinite(p))return null;return {pc:p>=1?Math.max(100,Math.round(p*100)):Math.min(99,Math.round(p*100)),at:Math.round(r.v),gv,road:r.road||null,txt:esc(t.replace(/^היעד /,"").replace(/ בשבוע$/,"").replace(/ ומעלה$/,""))}}
const gbar=(G,extra)=>'<span class="k-goal"><span class="bar'+(G.pc>=100?" good":"")+'"><i style="width:'+Math.max(0,Math.min(G.pc,100))+'%"></i></span><span class="k-gt">'+gof(G)+(extra||"")+"</span></span>";
const gof=G=>G.road&&G.gv?(Math.round(G.gv)===G.at?"בדיוק על ":G.pc>=100?"מעל ":"מתחת ל")+(Math.round(G.gv)===G.at||G.pc>=100?"היעד":"יעד")+" של השבוע ("+n(G.gv)+")":G.pc+"% מהיעד ("+G.txt+")";
const needT=G=>G&&G.road&&G.road.need!=null?(G.road.need>0?"כדי להגיע ל-"+n(G.road.go)+" בשבוע עד "+G.road.dt+" צריך מעכשיו לגדול ב-"+n1(G.road.need)+"% בכל שבוע":"הרמה של השבועות האחרונים כבר מעל "+n(G.road.go)+" בשבוע"):"";
const pbar=(p,good)=>'<span class="k-goal pb5"><span class="bar'+(good?" good":"")+'"><i style="width:'+Math.max(2,Math.min(p||0,100)).toFixed(0)+'%"></i></span></span>';
// five weeks as a small line, time left to right, the last week a dot
function kspark(a){if(!a||a.length<2)return "";const W=120,H=34,vs=a.map(o=>o.v),mn=Math.min.apply(null,vs),mx=Math.max.apply(null,vs),k=mx-mn||1;
 const P=a.map((o,i)=>[(i*W/(a.length-1)).toFixed(1),(H-4-(o.v-mn)/k*(H-10)).toFixed(1)]),p=P.map(q=>q.join(",")).join(" "),L=P[P.length-1];
 return '<svg viewBox="0 0 '+W+" "+H+'" preserveAspectRatio="none" aria-hidden="true"><polygon class="sa" points="0,'+H+" "+p+" "+W+","+H+'"/><polyline class="sl" vector-effect="non-scaling-stroke" points="'+p+'"/><path class="se1" vector-effect="non-scaling-stroke" d="M'+L[0]+" "+L[1]+'h0"/><path class="se2" vector-effect="non-scaling-stroke" d="M'+L[0]+" "+L[1]+'h0"/></svg>'}
// one station of the path as a card: its number, its change, its goal or its comparison, five weeks; a press opens it
function kcard(g,o){return '<a class="d-card d-kpi" href="'+href({v:"st",g,m:null})+'" data-st="'+g+'"><span class="k-l"><span class="k-ic">'+ICN[g]+"</span>"+esc(QS[g].name)+'</span><span class="k-row"><span class="k-v">'+o.big+"</span>"+(o.unit?'<span class="k-u">'+esc(o.unit)+"</span>":"")+(o.chip||"")+'</span><span class="k-g">'+(o.goal||"")+"</span>"+(o.spark?'<span class="k-sp">'+o.spark+"</span>":"")+"</a>"}
const ktag=t=>'<span class="k-gn"><span class="ptag">'+t+"</span></span>";
function kW(C,g){const s=QS[g],r=M(C,s.key);if(!r)return "";const a=w5(C,g),G=qgoal(r),wk=wkS(C);let goal;
 const cnt=g==="share"&&C.end&&r.v!=null?n(C.wsum("share",C.end))+" שיתופים השבוע. ":"";
 if(G)goal=gbar(G);
 else if(a&&a.length>2&&!(g==="visit"&&vbrk(addD(a[Math.max(0,a.length-5)].e,-6),C.end))){const p=a.slice(0,-1).slice(-4);goal='<span class="k-goal"><span class="k-gt">'+cnt+"ממוצע "+(p.length===4?"4 השבועות הקודמים":"השבועות הקודמים")+": "+(s.per?f1:n)(p.reduce((x,o)=>x+o.v,0)/p.length)+(s.per?s.gu:"")+"</span></span>"}
 else goal=cnt?'<span class="k-goal"><span class="k-gt">'+cnt+"</span></span>":"";
 return kcard(g,{big:r.big,chip:wchip(C,g),unit:r.v==null?r.unit||"":s.u||r.unit||"",goal:goal+(r.win&&wk&&r.win!==wk?ktag((r.pooled?"4 שבועות יחד, ":"שבוע ")+esc(r.win)):""),spark:kspark(a)})}
function kT(C,g){const s=QS[g];if(!s.ser){const r=M(C,s.key);return kcard(g,{big:'<span class="mu5">'+(r?r.big:"-")+"</span>",goal:ktag("נמדד פעם בשבוע")})}
 const tN=tnow(C,s.ser),Y=yst(C,s.ser),yf=C.yfull(s.ser);if(tN==null)return kcard(g,{big:'<span class="mu5">-</span>',goal:'<span class="k-gn">עוד אין נתון להיום</span>'});
 return kcard(g,{big:n(tN),unit:g==="inst"&&C.instTodayMin&&tN>0?"לפחות":g==="share"?"שיתופים":"",chip:Y?'<span class="chip nt">'+sgn(tN-Y.same)+"</span>":"",goal:'<span class="k-gn">'+(Y?"אתמול באותה שעה: "+n(Y.same):yf!=null?"אתמול, יום שלם: "+n(yf):"")+"</span>"})}
function kM(C,g){const s=QS[g],r=M(C,s.key);if(!r)return "";const t=tmo(C,s.key),a=t?w4(C,g):null;
 return t?kcard(g,{big:t.big,unit:t.unit||s.u||"",goal:'<span class="k-gn">'+(was28(C,g)||esc(t.lines[0]||""))+"</span>",spark:kspark(a)}):kcard(g,{big:'<span class="mu5">'+r.big+"</span>",goal:s.ser?'<span class="k-gn">לא הגיע עכשיו</span>':ktag("נמדד פעם בשבוע")})}
// the top card: the headline, why, the main number on an Israeli plate, and under them the period's chart
function plate(num,cap,al){return '<div class="d-plate-w"><div class="d-plate" role="img" aria-label="'+esc(al)+'"><span class="il">'+FLAG+'IL</span><span class="num">'+num+"</span></div>"+(cap?'<p class="d-plate-cap">'+cap+"</p>":"")+"</div>"}
const hero=(wk,t,w,pl,under)=>'<section class="d-card d-hero h5"><div><p class="d-wk">'+wk+"</p><h2>"+t+"</h2>"+(w||"")+"</div>"+(pl||"")+(under||"")+"</section>";
function wkbars(a,goal,fm,o){fm=fm||n;o=o||{};const gw=a.map(x=>o.gw?o.gw(x.e):null),mx=Math.max.apply(null,a.map(x=>x.v).concat(goal?[goal]:[],o.g2?[o.g2]:[],gw.map(x=>x||0)))*(goal||o.g2?1.15:1.12)||1,gut=goal||o.g2?' style="padding-left:'+(o.gut||84)+'px"':"",lg=gw[gw.length-1];
 let h='<div class="wb'+(o.sm?" sm":"")+'" dir="ltr"'+gut+' role="img" aria-label="'+esc((o.al||"השבועות האחרונים")+": "+a.map((x,i)=>dm(x.e)+" "+fm(x.v)+(gw[i]?" (היעד "+fm(gw[i])+")":"")).join(", ")+(goal?". "+(o.gl||"יעד")+" "+fm(goal):"")+(o.g2?". "+o.g2l+" "+fm(o.g2):""))+'">';
 a.forEach((x,i)=>{h+='<div class="wb-c'+(i===a.length-1?" cur":"")+((goal||o.gw)&&x.v/mx>=(o.sm?.3:.22)?" in":"")+'"><span class="wb-v">'+fm(x.v)+'</span><span class="wb-b" style="height:'+(x.v/mx*100).toFixed(1)+'%"></span>'+(gw[i]?'<i class="wb-t" style="bottom:'+(gw[i]/mx*100).toFixed(1)+'%"></i>':"")+'<span class="wb-x">'+(i?"":"עד ")+dm(x.e)+"</span></div>"});
 if(goal)h+='<div class="wb-g" style="bottom:calc(24px + (100% - 24px) * '+(goal/mx).toFixed(3)+')"><span>'+(o.gl||"יעד")+" "+fm(goal)+"</span></div>";
 if(o.g2)h+='<div class="wb-g g2" style="bottom:calc(24px + (100% - 24px) * '+(o.g2/mx).toFixed(3)+')"><span>'+o.g2l+" "+fm(o.g2)+"</span></div>";
 return h+"</div>"+(lg||gw.some(x=>x)?'<div class="lg5"><span><i class="y"></i>היעד של כל שבוע'+(lg?". השבוע: "+fm(lg):"")+"</span></div>":"")}
// the goal of a week that ends on e: only weeks that began after the road to 31.3 was drawn (6.12) have one
const wkGoal=C=>e=>addD(e,-6)>="2026-12-06"?C.nsTarget(e):null;
function heroW(C){const L=lead(C),r=M(C,"checks"),a=w5(C,"check"),G=qgoal(r),nt=needT(G);
 return hero(wkS(C)?"השבוע: "+wkS(C):"השבוע",esc(L.t),L.w?'<p class="d-why">'+L.w+"</p>":"",r&&r.v!=null?plate(r.big,"<b>בדיקות רכב השבוע</b>"+(G?"<br>"+gof(G):""),r.big+" בדיקות רכב השבוע"):"",
  a?'<div class="cum hw"><p class="k-gn">בדיקות רכב בחמשת השבועות האחרונים.'+(nt?" "+nt+".":"")+"</p>"+wkbars(a,null,null,{sm:1,gw:wkGoal(C),al:"בדיקות רכב בשבועות האחרונים"})+"</div>":"")}
// Friday and Saturday are quieter in every count, so on those days and on Sunday the difference from yesterday has a plain reason
const wkndT=(C,un)=>{const w=new Date(C.td+"T12:00:00Z").getUTCDay();return w===0?" אתמול היה שבת, יום עם פחות "+un+".":w===5||w===6?" בסוף השבוע יש פחות "+un+" מבימים אחרים.":""};
const LATE="חלק מהטלפונים מדווחים באיחור של שעה או שעתיים, ולכן המספר של היום יכול עוד לגדול.";
const oldAns=C=>!!(C.d&&C.d.at&&ild(C.d.at)<C.td);   // the newest answer is of an earlier day: just after midnight, or when nothing new arrives
function heroT(C){if(oldAns(C)){const o=ild(C.d.at),v=tnow(C,"car_lookup");return hero("היום, יום "+DAYN[new Date(C.td+"T12:00:00Z").getUTCDay()]+" "+dm(C.td),"עוד אין נתונים של היום.",'<p class="d-why">התשובה האחרונה היא מ-'+asOf(C)+"."+(v!=null?" ב-"+dm(o)+" היו עד אז <b>"+n(v)+"</b> בדיקות רכב.":"")+" ננסה שוב בדקות הקרובות.</p>","","")}
 const tN=tnow(C,"car_lookup"),Y=yst(C,"car_lookup"),tm=asT(C),yf=C.yfull("car_lookup"),wd=new Date(C.td+"T12:00:00Z").getUTCDay();let t,w="";
 const full=Y?Y.full:yf,yl=full!=null?"אתמול, יום שלם: <b>"+n(full)+"</b>.":"";
 if(tN==null)t="עדיין אין נתונים להיום.";
 else if(Y&&Y.same<10){t="היום רק התחיל.";w=n(tN)+(tN===1?" בדיקה":" בדיקות")+" עד "+tm+". "+yl}
 else if(Y){const df=tN-Y.same,k=Math.abs(df);t=!df?"אותו מספר בדיקות כמו אתמול באותה שעה":(k===1?"בדיקה אחת ":n(k)+" בדיקות ")+(df<0?"פחות":"יותר")+" מאתמול באותה שעה";w="אתמול באותה שעה היו <b>"+n(Y.same)+"</b>, ובסוף היום <b>"+n(Y.full)+"</b>."+(df<0?" "+LATE:"")}
 else{t=n(tN)+" בדיקות רכב היום, עד "+tm;w=yl}
 if(tN!=null)w+=wkndT(C,"בדיקות");
 return hero("היום, יום "+DAYN[wd]+" "+dm(C.td)+", עד "+tm,t,w?'<p class="d-why">'+w+"</p>":"",
  tN!=null?plate(n(tN),"<b>בדיקות רכב היום</b><br>עד "+tm,n(tN)+" בדיקות רכב היום"):"",cumH(C,"car_lookup",tN))}
function heroM(C){const L=leadM(C),t=tmo(C,"checks"),a=w4(C,"check");
 return hero(w28(C),esc(L.t),L.w?'<p class="d-why">'+L.w+"</p>":"",t?plate(t.big,"<b>בדיקות רכב ב-28 ימים</b>",t.big+" בדיקות רכב ב-28 ימים"):"",a?'<div class="cum hw"><p class="k-gn">בדיקות רכב בארבעת השבועות שבתוך החודש</p>'+wkbars(a,null,null,{sm:1,al:"בדיקות רכב בארבעת השבועות"})+"</div>":"")}
const pathH=(C,mode)=>'<div class="d-path-h"><h3>המסלול של משתמש</h3><span>'+(mode==="t"?"היום עד "+asT(C)+", מול אתמול באותה שעה":mode==="m"?w28(C):"צבע מופיע רק כשהשינוי חורג מהתנודה הרגילה")+"</span></div>";
// what moved the checks this week: the five sources that changed most
function movedRows(C){const R=srcRows(C);if(!R)return "";const T=R.filter(x=>x.d).sort((p,q)=>Math.abs(q.d)-Math.abs(p.d)).slice(0,5);if(!T.length)return "";const mx=Math.abs(T[0].d)||1;
 return T.map(x=>'<div class="mv '+(x.d<0?"neg":"pos")+'"><span class="t">'+(SRCS[x.k]||esc(x.nm[0]))+'</span><span class="tr"><i style="width:'+Math.max(4,Math.abs(x.d)/mx*100).toFixed(0)+'%"></i></span><span class="n">'+sgn(x.d)+"</span></div>").join("")}
function movedCard(C){const m=movedRows(C);return m?'<div class="d-card d-lc"><h3 class="d-h">מה הזיז את הבדיקות השבוע <small>מול שבוע שעבר</small></h3>'+m+'<a class="more" href="'+href({v:"st",g:"check",m:null})+'" data-st="check">כל המקורות ‹</a></div>':""}
// a state row: a dot with a shape (not only a colour), one sentence, and a tag when it is off its goal
const SD={ok:["ok","✓"],warn:["warn","!"],bad:["bad","!"],nt:["nt",""]},TAGS={ok:["ok","תקין"],warn:["warn","חורג מהרף"],bad:["bad","לא עומד ברף"]};
const sr=(st,b,sub,tag)=>'<div class="sr"><span class="sd '+SD[st][0]+'" aria-hidden="true">'+SD[st][1]+'</span><span class="x"><b>'+b+"</b>"+(sub?"<span>"+sub+"</span>":"")+"</span>"+(tag?'<span class="tag '+tag[0]+'">'+tag[1]+"</span>":"")+"</div>";
// the bots: a bot switched off on purpose, or one that skipped because there was nothing to do, is not a fault
function botsRow(C){const BL=C.BL;if(!BL)return sr("nt","לוח הבוטים לא הגיע עכשיו","");const ok=BL.filter(o=>o.st[0]==="ok").length,off=BL.filter(o=>o.s==="off").length,skip=BL.filter(o=>o.s!=="off"&&o.c==="skipped").length,f=BL.filter(o=>o.st[0]==="bad"||o.st[0]==="warn");
 const parts=[f.length?f.slice(0,2).map(o=>esc(o.he)+": "+o.st[1]).join(", ")+(f.length>2?" ועוד "+n(f.length-2):""):"",off?(off===1?"אחד כובה בכוונה":n(off)+" כובו בכוונה"):"",skip?(skip===1?"אחד דילג כי לא היה צורך":n(skip)+" דילגו כי לא היה צורך"):""].filter(Boolean);
 return sr(f.some(o=>o.st[0]==="bad")?"bad":f.length?"warn":"ok",n(ok)+" מתוך "+n(BL.length)+" בוטים רצו כרגיל",parts.join(". "))}
function alertsRow(C){const a=M(C,"alerts24");if(!a||a.s==="nodata")return a?sr("nt","יומן התקלות לא הגיע עכשיו",""):"";
 return a.v>0?sr(a.crit?"bad":"warn",a.v===1?"תקלה אחת פתוחה":n(a.v)+" תקלות פתוחות",a.lines[0]||"")
  :a.quiet?sr("nt",a.quiet===1?"תקלה קטנה אחת, בטיפול":n(a.quiet)+" תקלות קטנות, בטיפול",a.lines[0]||""):sr("ok","אין תקלות פתוחות","")}
function storeRow(C){const st=M(C,"store"),ra=M(C,"rating"),RA=C.d.rating;if(!st)return "";const q=qsc(st.s),nx=C.nxt?"הגרסה הבאה, "+esc(C.nxt.name||"")+": "+(RS[C.nxt.state]||["מצב לא ידוע"])[0]:"";
 return sr(q,C.live?"האפליקציה באוויר"+(/^\d/.test(st.big)?", גרסה "+vrs(st.big):""):"האפליקציה: "+esc(C.GP.txt),[ra&&ra.v!=null&&RA?"דירוג "+gF("stars",ra.v)+", "+n(RA.n)+" דירוגים":"",nx].filter(Boolean).join(". "))}
function svcCard(C,mode){const h=M(C,"health"),sl=M(C,"slow"),cr=M(C,"crashes");
 let x='<div class="d-card d-lc"><h3 class="d-h">השירות <a href="'+href({v:"st",g:"health",m:null})+'" data-st="health">לפרטים ‹</a></h3><div class="sub-h">למשתמשים'+(mode==="m"?' <span class="ptag">השבוע</span>':"")+"</div>";
 if(mode==="t"){const f=h&&h.today?num0(h.today.big):null,c=cr&&cr.today?num0(cr.today.big):null;
  x+=sr("nt",f==null?(C.d.errors&&C.d.errors["ga4 events"]?"הכשלים של היום לא הגיעו עכשיו":"עוד אין נתון להיום"):!f?"אף בדיקה לא נכשלה היום":f===1?"בדיקה אחת לא הצליחה היום":n(f)+" בדיקות לא הצליחו היום",(f?"כולל מספר שלא נמצא במאגר. ":"")+(c!=null?"קריסות היום: "+n(c):"")+(asT(C)!==asOf(C)?(c!=null?". ":"")+"נספר עד "+asT(C)+".":""))}
 else if(h){const q=qsc(h.s);x+=sr(q,h.v!=null?h.big+" מהבדיקות קיבלו תשובה":h.s==="nodata"?"הנתון על הבדיקות לא הגיע עכשיו":"עוד אין מספיק בדיקות כדי לשפוט",h.s==="nodata"?"":[h.lines[0],h.tt?esc(h.tt):""].filter(Boolean).join(". "),q==="bad"||q==="warn"?TAGS[q]:null);
  [sl,cr].forEach(r=>{if(r&&(r.s==="bad"||r.s==="warn"))x+=sr(r.s,esc(ROWN[r.id]||r.name)+": "+r.big+(r.unit?" "+esc(r.unit):""),r.tt?esc(r.tt):"",TAGS[r.s]);else if(r&&r.s==="nodata"&&h&&h.s!=="nodata")x+=sr("nt",esc(ROWN[r.id]||r.name)+": הנתון לא הגיע עכשיו","")})}
 return x+storeRow(C)+'<div class="sub-h">מאחורי הקלעים</div>'+alertsRow(C)+botsRow(C)+"</div>"}
// the road to the 31.3 decision: three conditions, each with how far it is (the lines and the amount come with the data, not from this code)
function gateD(C){const L=C.LG,g=L&&L.gl&&L.gl.checks,r=M(C,"checks"),ra=C.d.rating&&C.d.rating.ok?C.d.rating:null,e=L&&L.gw?addD(L.gw,6):null,over=!!e&&C.td>e,
  hw=over?((lgItem(C,"checks")||{}).hist||[]).find(x=>x[0]===L.gw):null,cur=over?C.end>=e&&C.week(e)||(hw?hw[1]:null):r&&r.v!=null?r.v:null;
 return {g,cur,over,wk:over?"בשבוע שנספר, "+rng([L.gw,e]):"השבוע",ra,R:C.d.rev||null,days:L&&L.gate?between(C.td,L.gate):null,dt:L&&L.gate?dm(L.gate):"31.3"}}
const revN="מקור הכנסה פעיל אחד";
// where the week stands between the two lines of the decision
const gst=D=>{const g=D.g,c=D.cur;return !g||c==null?"":c>=g.go?(D.over?"":"כבר ")+"מעל "+n(g.go)+", המספר להמשך":g.turn&&c<g.turn?D.over?"מתחת ל-"+n(g.turn)+", המספר לשינוי כיוון":"עוד מתחת ל-"+n(g.turn)+". אם זה יישאר כך ב-"+D.dt+", משנים כיוון":"בין "+n(g.turn)+" (שינוי כיוון) ל-"+n(g.go)+" (המשך)"};
function gateCard(C){const D=gateD(C),g=D.g,ra=D.ra,R=D.R,p=g&&D.cur!=null?D.cur/g.go*100:null;
 return '<div class="d-card d-lc"><h3 class="d-h">הדרך ל-'+D.dt+' <a href="'+href({v:"st",g:"money",m:null})+'" data-st="money">לפרטים ‹</a></h3><p class="k-gn g5">שלושת התנאים להמשך.'+(D.days==null?"":D.days>1?" עוד "+n(D.days)+" ימים.":D.days===1?" ההכרעה מחר.":D.days===0?" ההכרעה היום.":" ההכרעה הייתה ב-"+D.dt+".")+"</p>"
  +(g?sr(p>=100?"ok":"nt",n(g.go)+" בדיקות רכב בשבוע",(p!=null?D.wk+(D.over?": ":" ")+n(D.cur)+", "+gst(D)+".":D.over?"המספר של השבוע שנספר עוד לא הגיע.":"המספר של השבוע לא הגיע עכשיו.")+pbar(p,p>=100)):"")
  +(R&&R.ils>0?sr(R.y&&R.ils>=R.y?"ok":"nt",revN,esc(revSt(R))+(R.y?pbar(R.ils/R.y*100,R.ils>=R.y):"")):sr("bad",revN,R?"עדיין אין":"עוד לא נרשם",["bad","עוד לא התחיל"]))
  +(ra?sr(ra.avg>=4.5&&ra.n>=60?"ok":"nt","60 דירוגים בחנות, 4.5 ומעלה","יש "+n(ra.n)+" דירוגים, ממוצע "+gF("stars",ra.avg)+(ra.n<60?". חסרים "+n(60-ra.n):"")+pbar(ra.n/60*100,ra.n>=60&&ra.avg>=4.5)):sr("nt","60 דירוגים בחנות, 4.5 ומעלה","הדירוגים לא הגיעו עכשיו מ-Google Play"))+"</div>"}
// what waits for Dudu, live: now (asked in a thread, no date) and soon (dated). A «בוצע» press or an answer drops a line at once
function waitCard(C){const my=qmine(C),Cl=C.d.cal,sy=Cl&&Cl.sync?hm(Cl.sync):"",tk=href({v:"tasks",g:null,m:null});
 if(!my)return '<div class="d-card d-lc d-wt"><h3 class="d-h">מחכה לך</h3><p class="d-none">היומן לא הגיע עכשיו.</p></div>';
 const now=my.filter(o=>due(C,o)),soon=my.filter(o=>!due(C,o)),row=(o,cls)=>'<a class="td" href="'+tk+'" data-v="tasks"><span class="dt '+cls+'">'+whenL(C,o)+'</span><span class="w"><span class="w2">'+esc(o.what)+"</span>"+(o.owner?"<small>בשרשור «"+esc(thr(o.owner))+"»</small>":"")+"</span></a>";
 const cnt=k=>k?' <span class="cnt">'+n(k)+"</span>":"";
 return '<div class="d-card d-lc d-wt"><h3 class="d-h">מחכה לך <a href="'+tk+'" data-v="tasks">לרשימה המלאה ‹</a></h3>'
  +'<div class="grp"><span>עכשיו'+cnt(now.length)+"</span></div>"+(now.length?now.slice(0,4).map(o=>row(o,"now")).join("")+(now.length>4?'<a class="more" href="'+tk+'" data-v="tasks">עוד '+n(now.length-4)+" ‹</a>":""):'<p class="d-none">שום דבר לא מחכה לך עכשיו.</p>')
  +(soon.length?'<div class="grp"><span>בקרוב'+cnt(soon.length)+"</span></div>"+soon.slice(0,2).map(o=>row(o,"")).join(""):"")+(sy?'<p class="d-fresh">מסונכרן עם השרשורים. עודכן '+sy+"</p>":"")+"</div>"}
// above everything, only when there is something: a fault that is open now, numbers that did not arrive, what waits for him
function strips(C){const my=qmine(C),k=my?my.filter(o=>due(C,o)).length:0,a=M(C,"alerts24"),ms=miss(C);
 return (a&&a.v>0?'<a class="wstrip'+(a.crit?" bad":"")+'" href="'+href({v:"st",g:"health",w:"week",m:null})+'" data-st="health"><b>!</b><span>'+(a.v===1?"תקלה פתוחה: ":n(a.v)+" תקלות פתוחות. האחרונה: ")+(a.lines[0]||"")+"</span><i>לפתוח ‹</i></a>":"")
  +(ms.length?'<p class="wstrip ms"><b>!</b><span>'+missT(ms)+"</span></p>":"")
  +(k?'<a class="wstrip" href="'+href({v:"tasks",g:null,m:null})+'" data-v="tasks"><b>'+n(k)+"</b><span>"+(k===1?"דבר מחכה לך עכשיו":"דברים מחכים לך עכשיו")+"</span><i>לפתוח ‹</i></a>":"")}
// where people leave (24.12.2026): two short funnels over 28 whole days, the site by visits and the app by new phones; between two steps, how many
// stop there in a week. A share is marked up or down against the 28 days before only when the move is larger than chance (99%, 100 people and more on
// both sides), and not at all while a day on which the counting itself changed lies inside the two periods
const LBRK={get check(){return VBRK},back:"2026-12-02"};
// the installs of the launch week (18-25.10.2026) hardly removed the app: a period that holds them is no base for the removals of a later one
const LAUNCHED="2026-10-26";
const sigD=(a,A,b,B)=>{if(!(A>=100&&B>=100))return 0;const p=a/A,q=b/B,se=Math.sqrt(p*(1-p)/A+q*(1-q)/B);return se&&Math.abs(p-q)>2.576*se?(p>q?1:-1):0};
const pcS=x=>x==null||!isFinite(x)?"-":(x>=10?Math.round(x):Math.round(x*10)/10)+"%";
function leaveCard(C){const L=C.W&&C.W.leave,S1=L&&L.site,A1=L&&L.app;if(!S1||!S1.a||!S1.a[0]||!A1||!A1.a||!A1.a[0])return "";
 const wk4=x=>Math.max(0,Math.round(x/4)),gone4=(a,i)=>Math.max(0,wk4(a[i-1])-wk4(a[i])),clean=k=>{const d=LBRK[k];return !d||d<=L.p[0]||d>L.w[1]};
 // against the period before: grey words unless it really moved; lower is better only for removals
 const was=(a,b,i,k,low)=>{if(!b||!b[i-1]||!clean(k))return "";const g=sigD(a[i],a[i-1],b[i],b[i-1]),t="קודם "+pcS(b[i]/b[i-1]*100);return g?'<span class="'+((g>0)!==!!low?"up":"down")+'">'+(g>0?"▲ ":"▼ ")+t+"</span>":t};
 const top=(t,a,sub)=>'<div class="lf-s"><span class="t">'+t+(sub?"<small>"+sub+"</small>":"")+'</span><span class="v">'+n(wk4(a[0]))+' <small>בשבוע</small></span><span class="lf-b"><i style="width:100%"></i></span></div>';
 const step=(t,a,b,i,of,k,sub)=>{const w=was(a,b,i,k);return '<div class="lf-s"><span class="t">'+t+(sub?"<small>"+sub+"</small>":"")+'</span><span class="v">'+pcS(a[i]/a[i-1]*100)+" <small>"+of+(w?", "+w:"")+"</small> <em>"+n(wk4(a[i]))+'</em></span><span class="lf-b"><i style="width:'+Math.max(1,a[i]/a[0]*100).toFixed(1)+'%"></i></span></div>'};
 const s=S1.a,ap=A1.a,G=L.gone,co=C.W.coh,out=[gone4(s,1),gone4(s,2),gone4(ap,1),gone4(ap,2)];
 // came back within a week of the install, over the same four install weeks as the removals
 const back=(f,t)=>{let I=0,B=0;for(const d in co||{})if(d>=f&&d<=t){const o=co[d];I+=o[0];B+=(o[2]||0)+(o[3]||0)}return I?[I,B]:null};
 const bk=G&&back(G.w[0],G.w[1]),bk0=G&&addD(G.w[0],-28)>=QF?back(addD(G.w[0],-28),addD(G.w[0],-1)):null,lost=bk?wk4(bk[0]-bk[1]):0;
 const P=[[out[0],"באתר, לפני הבדיקה","כניסות בשבוע מסתיימות בלי לבדוק רכב."],[out[1],"באתר, אחרי התשובה","כניסות בשבוע מסתיימות אחרי שראו את הרכב, בלי לשמור אותו, בלי לעבור לחנות ובלי תזכורת ליומן."],[out[2],"באפליקציה, לפני הבדיקה הראשונה","מכשירים חדשים בשבוע לא בודקים רכב ביום הראשון."],[lost,"באפליקציה, אחרי ההתקנה","מכשירים חדשים בשבוע לא חוזרים בשבוע הראשון."]].sort((x,y)=>y[0]-x[0]);
 const gap=(k,t)=>'<p class="lf-d'+(k===P[0][0]?" mst":"")+'"><i aria-hidden="true">↓</i><span><b>כ-'+n(k)+"</b> בשבוע "+t+"</span></p>";
 const line=(t,sub,a,b,low)=>a&&a[0]?'<div class="lf-l"><span class="t">'+t+"<small>"+sub+'</small></span><span class="v">'+pcS(a[1]/a[0]*100)+"<small>"+n(a[1])+" מתוך "+n(a[0])+(b&&b[0]?", "+was(a,b,1,"",low):"")+"</small></span></div>":"";
 const by=Object.entries(S1.by||{}).sort((x,y)=>y[1][0]-x[1][0]),bigS=by.filter(e=>e[1][0]>=30),rest=bigS.reduce((x,e)=>x.map((v,i)=>Math.max(0,v-e[1][i])),s.slice(0,3)),row=(t,v)=>[t,n(v[0]),pcS(v[0]?v[1]/v[0]*100:null),pcS(v[1]?v[2]/v[1]*100:null)];
 const gw=G?dm(G.w[0])+" עד "+dm(G.w[1]):"";
 return '<section class="d-card d-lc lfc"><h3 class="d-h">איפה אנשים עוזבים <small>ממוצע לשבוע, '+dm(L.w[0])+" עד "+dm(L.w[1])+", לעומת 4 השבועות שלפניהם</small></h3>"
  +'<p class="lf-t"><b>הכי הרבה: '+P[0][1]+".</b> כ-"+n(P[0][0])+" "+P[0][2]+"</p>"+(F=>matchMedia("(max-width:720px)").matches?det("כל השלבים, באתר ובאפליקציה",F):F)('<div class="lf2"><div><h4>באתר <small>כניסות</small></h4>'
  +top("נכנסו לעמוד הראשי",s)+gap(out[0],"לא בודקות רכב")+step("בדקו רכב",s,S1.b,1,"מהכניסות","check")+gap(out[1],"יוצאות אחרי התשובה")+step("השאירו דרך לחזור",s,S1.b,2,"מהבודקים","back","שמרו רכב, עברו לחנות או הוסיפו תזכורת ליומן")
  +"</div><div><h4>באפליקציה <small>מכשירים חדשים בישראל</small></h4>"
  +top("התקינו ופתחו",ap)+gap(out[2],"לא בודקים רכב ביום הראשון")+step("בדקו רכב תוך יום",ap,A1.b,1,"מהמתקינים","")+gap(out[3],"בודקים ולא שומרים")+step("שמרו רכב תוך יום",ap,A1.b,2,"מהבודקים","")
  +line("חזרו בשבוע הראשון","מי שהתקינו "+gw,bk,bk0)+(G&&G.a?line("הסירו בתוך 7 ימים","מי שהתקינו "+gw,G.a,addD(G.w[0],-28)>=LAUNCHED?G.b:null,true):"")+"</div></div>")
  +(bigS.length>1?det("באתר, לפי מקור",tb5(["מאיפה הגיעו","כניסות ב-28 ימים","בדקו רכב","השאירו דרך לחזור"],bigS.map(e=>row(SRCS[e[0]]||esc(e[0]),e[1])).concat(rest[0]?[row("כל השאר",rest)]:[]))+'<p class="k-gn">«בדקו רכב» מתוך הכניסות, «השאירו דרך לחזור» מתוך מי שבדקו.</p>'):"")
  +'<p class="k-gn">באתר נספרות כניסות ולא אנשים.'+(L.w[0]<VBRK?" עד "+dm(VBRK)+" נספרו גם פתיחות של מערכות אוטומטיות, ולכן אחוז הבודקים האמיתי גבוה יותר.":"")+"</p></section>"}
function renderHome(C){const mode=TD()?"t":MO()?"m":"";
 let h='<div class="d-home">'+strips(C)+'<div class="h-top">'+(mode==="t"?heroT(C):mode==="m"?heroM(C):heroW(C))+liveCard(C)+"</div>"+(mode==="t"&&oldAns(C)?"":pathH(C,mode));
 if(!(mode==="t"&&oldAns(C)))h+='<nav class="d-path" aria-label="המסלול של משתמש">'+ROUTE.map(g=>mode==="t"?kT(C,g):mode==="m"?kM(C,g):kW(C,g)).join("")+"</nav>"+(mode==="t"?"":leaveCard(C));
 return h+'<section class="d-low l5">'+(mode?svcCard(C,mode==="t"&&oldAns(C)?"":mode)+gateCard(C):'<div class="d-stack">'+movedCard(C)+gateCard(C)+"</div>"+svcCard(C,""))+waitCard(C)+"</section></div>"}
// ---- a station's screen: where am I, the number with one sentence and its period, its weeks, what feeds it (each line opens its evidence in place), open questions, freshness
const crumb=t=>'<nav class="d-crumb" aria-label="איפה אני"><a href="?v=home" data-v="home">מצב העסק</a><span aria-hidden="true">‹</span><b role="heading" aria-level="2">'+esc(t)+"</b></nav>";
const headS=(g,big,unit,mid,ins,sm)=>'<section class="d-card d-dhead"><div class="d-big"><span class="l"><span class="k-ic">'+ICN[g]+"</span>"+esc(QS[g].name)+'</span><span class="v">'+big+(unit?" <small>"+esc(unit)+"</small>":"")+"</span>"+(mid||"")+'</div><div class="d-ins">'+ins+(sm?"<small>"+sm+"</small>":"")+"</div></section>";
const card=(o,t,sm,body)=>'<div class="d-card d-lc '+o+'"><h3 class="d-h">'+t+(sm?" <small>"+sm+"</small>":"")+"</h3>"+body+"</div>";
// an opened line stays open when the minute's refresh redraws the screen (GOPEN, by screen and title)
let GKN={};
const gk=t=>{let k=(S.v+"|"+(S.g||"")+"|"+S.w+"|"+String(t).replace(/<[^>]+>/g,"")).slice(0,110);const c=GKN[k]=(GKN[k]||0)+1;if(c>1)k+="#"+c;return ' data-gk="'+esc(k)+'"'+(GOPEN.has(k)?" open":"")};
const det=(t,body)=>body?'<details class="d5"'+gk(t)+"><summary>"+t+'</summary><div class="d5b">'+body+"</div></details>":"";
const drh=(r,re)=>{const x=r&&(r.drill||[]).filter(Boolean).find(y=>re.test(y.h));return x?x.html:""};
const drAll=(r,skip)=>r?(r.drill||[]).filter(Boolean).filter(y=>!skip||!skip.test(y.h)).map(y=>det(y.h,y.html)).join(""):"";
// the week and the month on the screen by their dates: until 12:00 yesterday is not in them yet
const srcW=C=>"גוגל אנליטיקס"+(wkS(C)?", "+wkS(C):""),pulled=C=>"נמשך "+asOf(C);
const fresh=a=>'<div class="d-card d-lc of"><p class="fresh">'+a.filter(Boolean).map(x=>"<span>"+x+"</span>").join("")+"</p></div>";
const tb5=(heads,rows,foot)=>'<table class="tb"><tr>'+heads.map((h,i)=>"<th"+(i?' class="r"':"")+">"+h+"</th>").join("")+"</tr>"+rows.map(r=>"<tr>"+r.map((c,i)=>"<td"+(i?' class="r"':"")+">"+(i===1?"<b>"+c+"</b>":c)+"</td>").join("")+"</tr>").join("")+(foot?'<tr class="sum">'+foot.map((c,i)=>"<td"+(i?' class="r"':"")+"><b>"+c+"</b></td>").join("")+"</tr>":"")+"</table>";
const stw=s=>s==="ok"?"תקין":s==="warn"?"חורג מהרף":s==="bad"?"לא עומד ברף":"";
const ptg=(C,r)=>r&&r.win&&/\d+\.\d+ עד \d/.test(r.win)&&r.win!==wkS(C)?' <span class="ptag">'+esc(r.win)+"</span>":"";
// the evidence of a number, opened in place: what is counted, how, the source, when the data was pulled, who owns it
function evid(C,id,extra){const r=M(C,id);if(!r)return "";const m=r.m;
 return '<div class="ev"><span><b>מה סופרים:</b> '+esc(m.def)+"</span><span><b>איך:</b> "+esc(m===REG.checks&&C.LG&&C.LG.gw&&C.td>addD(C.LG.gw,6)?m.how.replace(/ זה המספר היחיד עם יעד שבועי.*$/,""):m.how)+"</span>"+(extra?"<span>"+extra+"</span>":"")+"<span><b>מקור:</b> "+esc(m.src)+" · <b>נמשך:</b> "+(r.at||asOf(C))+" · <b>אחראי:</b> "+esc(thr(m.owner))+"</span></div>"}
function irow(nm,sub,vl,vsub,extra,more){const row='<span class="nm">'+nm+(sub?"<small>"+sub+"</small>":"")+'</span><span class="vl">'+vl+(vsub?"<small>"+vsub+"</small>":"")+"</span>";
 return more?'<details class="irow ird"'+gk("i:"+nm)+"><summary>"+row+(extra||"")+'<span class="ir-m">מה סופרים, ואיך</span></summary>'+more+"</details>":'<div class="irow">'+row+(extra||"")+"</div>"}
// a metric as an input line of its station; o: {nm, sub, big, vsub, extra, ev, nodrill}
function mrow(C,id,o){const r=M(C,id);if(!r)return "";o=o||{};
 const sub=(o.sub!=null?o.sub:[r.tt&&r.tt!=="אין יעד"?esc(r.tt):"",r.lines[0]||""].filter(Boolean).join(" · "))+(r.prev?'<span class="pv">בשבוע הקודם '+r.prev+"</span>":"");
 return irow(esc(o.nm||ROWN[id]||r.name),sub+ptg(C,r),o.big||r.big,o.vsub!=null?o.vsub:stw(r.s),o.extra||"",evid(C,id,o.ev)+(o.nodrill?"":drAll(r)))}
const chgW=a=>a&&a.length>1?a[a.length-1].v-a[a.length-2].v:null;
// from a site visit to an app install (live-76, Dudu 2.12): installs through the site's store buttons per 100 visits, this week and last week
function siteConv(C){const W=C.W,AS=W&&W.appSrc,ge=C.ge,v0=C.ev?ge(C.E0,"web_visit"):null,v1=C.ev?ge(C.E1,"web_visit"):null;if(!AS||AS[0].site==null||!v0)return "";
 const s0=AS[0].site,s1=AS[1]?AS[1].site:null,per=(a,b)=>a==null||!b?"-":(a/b*100).toFixed(a/b<.1?1:0)+"%",cl=C.ev?ge(C.E0,"web_install_click"):null;
 return card("o7","מהאתר לאפליקציה",wkS(C),'<div class="st4"><div><b>'+per(s0,v0)+"</b><span>מהכניסות הסתיימו בהתקנה</span></div><div><b>"+n(s0)+"</b><span>התקינו דרך כפתור באתר, מתוך "+n(v0)+" כניסות</span></div>"
  +(s1!=null&&v1?"<div><b>"+per(s1,v1)+"</b><span>בשבוע הקודם ("+n(s1)+" מתוך "+n(v1)+")</span></div>":"")+"</div>"
  +'<p class="k-gn">נספר מי שלחץ באתר על כפתור שמוביל ל-Google Play ופתח את האפליקציה בפעם הראשונה. מי שחיפש אחר כך את האפליקציה בחנות בעצמו לא נכלל, ובאייפון אין אפליקציה, ולכן זה המספר הנמוך ביותר האפשרי.'+(cl!=null?" בעמוד הראשי נלחצו כפתורי ההתקנה "+(cl===1?"פעם אחת":n(cl)+" פעמים")+"; בשאר הדפים נספרת רק ההתקנה עצמה.":"")+(vbrk(addD(C.end,-13),C.end)?" מ-"+dm(VBRK)+" לא נספרות כניסות של מערכות אוטומטיות, ולכן חלק מעלייה באחוז הוא שינוי בספירה.":"")+"</p>")}
// how much of Google's traffic lands on the main page, the only one that "visits" counts (28 days, as Search Console gives its pages)
function gMain(C){const S=C.d.seo,P=S&&S.pages,all=S&&S.days?S.days.slice(-28).reduce((x,q)=>x+q[1],0):0;if(!P||!all)return "";const o=P.find(q=>/^(https?:\/\/[^/]+)?\/?$/.test(q[0])),v=o?Math.round(o[1]):0;
 return "ב-28 ימים היו <b>"+n(all)+"</b> כניסות מגוגל, ורק <b>"+n(v)+"</b> מהן לעמוד הראשי. השאר נכנסו לדפים אחרים, ולא נספרות ב«כניסות» שלמעלה."}
function stVisit(C){const r=M(C,"visits"),a=w5(C,"visit"),g=M(C,"google"),im=M(C,"impressions"),pg=M(C,"pages"),cp=M(C,"campChecks"),c=chgW(a);
 const ctr=im&&im.lines.find(l=>/שיעור הלחיצה/.test(l)),all=Object.values((cp&&cp.rows||[]).reduce((m,o)=>{const k=isFbg(o.k)?o.k:"n:"+o.nm,x=m[k];if(x){x.vi+=o.vi;x.ck+=o.ck;x.ins=x.ins==null||o.ins==null?null:x.ins+o.ins}else m[k]={...o};return m},{})).sort((x,y)=>y.vi-x.vi||y.ck-x.ck),sum=(A,k)=>A.some(o=>o[k]==null)?null:A.reduce((x,o)=>x+o[k],0),fb=all.filter(o=>isFbg(o.k));
 // one row for all the Facebook groups together; the posts in them open under the table
 const LR=(fb.length>1?all.filter(o=>!isFbg(o.k)).concat([{k:"fbg",nm:"קבוצות פייסבוק",vi:sum(fb,"vi"),ck:sum(fb,"ck"),ins:sum(fb,"ins")}]):all).sort((x,y)=>y.vi-x.vi||y.ck-x.ck),cutN=LR.length<=8?8:6,top=LR.slice(0,cutN),rest=LR.slice(cutN),row=o=>[o.nm,n(o.vi),n(o.ck),n(o.ins)],HD=["קישור","נכנסו","בדיקות","התקינו"];
 let h=headS("visit",r.big,"כניסות",'<span class="cmp">'+wchip(C,"visit")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם."+(cp&&cp.v!=null&&all.length?" מהקישורים שלנו נכנסו <b>"+n(sum(all,"vi"))+"</b>.":""):"השבוע."),wkL(C)+" נספרות כניסות לעמוד הראשי, זה שבו בודקים רכב.");
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים","",wkbars(a,null,null,{al:"כניסות לאתר בשבועות האחרונים"})+(vbrk(addD(a[0].e,-6),C.end)?'<p class="k-gn">מ-'+dm(VBRK)+" לא נספרות פתיחות של מערכות אוטומטיות, בעיקר של פייסבוק, שפותח כל קישור שמפורסם בו. לפני כן הן נספרו, ולכן ירידה מול השבועות ההם היא קודם כול שינוי בספירה.</p>":"")):"");
 if(g&&g.s!=="nodata")h+=card("o4","חיפוש בגוגל"+ptg(C,g),"",'<div class="st4"><div><b>'+g.big+"</b><span>כניסות מגוגל"+(g.dl?", "+g.dl:"")+"</span></div>"+(im?"<div><b>"+im.big+"</b><span>הופעות בגוגל</span></div>":"")+(ctr?"<div><b>"+ctr.split(": ").pop()+"</b><span>לחצו, מתוך מי שראה</span></div>":"")+(pg&&pg.v!=null?"<div><b>"+pg.big+"</b><span>דפים בגוגל"+(pg.unit?", "+esc(pg.unit):"")+(pg.s==="nodata"&&C.d.metrics&&C.d.metrics.index?", נבדק "+hm(C.d.metrics.index.at):"")+"</span></div>":"")+'</div><p class="k-gn">'+gMain(C)+" גוגל מוסר את נתוני החיפוש באיחור של 3 ימים, ולכן השבוע כאן מוקדם יותר.</p>"+drAll(g)+drAll(im)+drAll(pg));
 h+=card("o6","איך סופרים כניסה","",evid(C,"visits",r.lines[0]?"<b>לצד זה:</b> "+r.lines[0]+". Cloudflare סופר ביקורים בכל הדפים לפי מדגם, ולכן המספר שלו גבוה יותר ומעוגל.":""))+siteConv(C)+"</div>";
 h+='<div class="d-col">'+card("o2","מאיפה הגיעו",wkS(C),drh(r,/מאיפה הגיעו/)+drAll(r,/מאיפה הגיעו/));
 if(cp&&cp.s!=="nodata")h+=card("o3","הקישורים שלנו",wkS(C),LR.length?tb5(HD,top.map(row).concat(rest.length?[["עוד "+n(rest.length)+" קישורים",n(sum(rest,"vi")),n(sum(rest,"ck")),n(sum(rest,"ins"))]]:[]),["סך הכול",n(sum(LR,"vi")),n(sum(LR,"ck")),n(sum(LR,"ins"))])
   +'<p class="k-gn">התקינו: פתחו את האפליקציה בפעם הראשונה אחרי הורדה דרך הקישור. ברוב הפוסטים יש קישור אחד לאתר וקישור אחד ישר לחנות, ולכן «התקינו» הוא לא חלק מ«נכנסו».</p>'
   +(fb.length>1?det("קבוצות פייסבוק, פוסט אחר פוסט ("+n(fb.length)+")",tb5(HD,fb.map(o=>/\|fb_groups$/.test(o.k)?["פוסטים אחרים בקבוצות"].concat(row(o).slice(1)):row(o)))):"")+(rest.length?det("שאר הקישורים ("+n(rest.length)+")",tb5(HD,rest.map(row))):"")+det("מהאתר לעמודים שלנו ברשתות",drh(cp,/לעמודים שלנו/)):'<p class="d-none">עוד אין השבוע כניסות מקישור עם נושא.</p>');
 return h+oqOrganic(C)+fresh([srcW(C),pulled(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
function oqOrganic(C){const r=M(C,"organic");if(!r||r.s==="nodata")return "";
 return '<div class="oq o5"><span class="q">הוכרע ב-23.12: כן · אחראים: שיווק ואסטרטגיה</span><h4>אנשים מגיעים גם בלי הפוסטים שלנו?</h4><p><b>'+r.big+"</b> מבדיקות האתר השבוע לא באו מקישורים שלנו. "+(r.lines[0]||"")+(r.lines[0]?".":"")+(r.dl?" "+r.dl+".":"")+"</p><p>"+(r.read||"")+"</p>"+drAll(r)+det("הכלל שלפיו הוכרע",'<p class="k-gn">לפחות 25% מהבדיקות באתר, ועלייה של 20% בשבוע.</p>')+"</div>"}
function stCheck(C){const r=M(C,"checks"),a=w5(C,"check"),G=qgoal(r),A=M(C,"checksApp"),S=M(C,"siteChecks"),c=chgW(a),gv=r.tg||(G&&G.gv)||null,m=movedRows(C),av=A&&A.v,sv=S&&S.v,pa=av>=0&&sv>=0&&av+sv?av/(av+sv)*100:null,rd=G&&G.road||(a||[]).some(x=>wkGoal(C)(x.e)!=null);
 const gi=C.LG&&C.LG.last&&LGR.checks?lgItem(C,LGR.checks):null,why=gi?lgWhy(C,gi):"";
 let h=headS("check",r.big,"בדיקות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"check")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם. ":"")+(c?cause(C,c<0):""),wkL(C)+(needT(G)?" "+needT(G)+"; 5% עד 7% בשבוע נחשב קצב טוב לחברה צעירה, ו-10% יוצא דופן.":""));
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים",rd?"מול היעד של כל שבוע":gv?"מול היעד":"",wkbars(a,rd?null:gv,null,{gw:rd?wkGoal(C):null,al:"בדיקות רכב בשבועות האחרונים"})):"")+(m?card("o3","מה הזיז את המספר","מול שבוע שעבר",m):"");
 h+=card("o6","עוד על הבדיקות","",drAll(r,/לפי מקור/)+det("המשפך השבועי",funnel(C))+det("כל הפעולות באפליקציה ובאתר",usageTable(C))+(why?det(gi.road&&gi.road.over?"מה היה היעד":rd?"איך נקבע היעד של כל שבוע":"למה זה היעד",why):"")+det("איפה יש יעד, ולמה",goalsMethod(C).replace('<section class="card" id="goals"><div class="ch"><h2>איפה יש יעד, ולמה</h2>','<div id="goals"><div class="ch">').replace(/<\/section>$/,"</div>"))+det("מה סופרים, ואיך",evid(C,"checks")))+"</div>";
 h+='<div class="d-col">'+(pa!=null?card("o2","איפה בדקו",wkS(C),'<div class="split" role="img" aria-label="'+n(av)+" באפליקציה, "+n(sv)+' באתר"><i style="width:'+pa.toFixed(1)+'%;background:var(--link)"></i><i style="width:'+(100-pa).toFixed(1)+'%;background:var(--bm)"></i></div>'+irow('<i class="sq a"></i>באפליקציה',A.lines.join(" · "),A.big,A.dl||"")+irow('<i class="sq"></i>באתר',S.lines[0]||"",S.big,S.dl||"")):"");
 h+=S?card("o4","מאיפה הגיעו הבדיקות באתר",wkS(C),drh(S,/לפי מקור/)+'<p class="k-gn">באפליקציה אין מקור לכל פתיחה, ולכן היא לא מתחלקת כאן.</p>'):"";
 return h+fresh([srcW(C),pulled(C),"אחראי: "+thr("מדידה")])+"</div></section>"}
function instT(C){const AS=C.W&&C.W.appSrc;if(!AS)return '<p class="d-none">גוגל אנליטיקס לא ענה הפעם על המקורות.</p>';const a=AS[0],b=AS[1]||{},sm=t=>'<span class="sm5">'+t+"</span>",R=(t,s,x,y)=>[t+(s?sm(s):""),n(x),y==null?"-":n(y)],oth=othN(a)||othN(b);
 const fam=fbFam,L=Object.entries(Object.entries(a.camp||{}).reduce((m,e)=>{const k=fam(e[0]);m[k]=(m[k]||0)+e[1];return m},{})).filter(e=>e[1]).sort((x,y)=>y[1]-x[1]),g=L.filter(e=>isFbg(e[0])),o=Object.entries(L.filter(e=>!isFbg(e[0])).reduce((m,e)=>{const k=linkNm(e[0]);m[k]=(m[k]||0)+e[1];return m},{})),nmG=k=>/\|fb_groups$/.test(k)?"פוסטים אחרים בקבוצות":linkNm(k);
 const rows=[R("מצאו את האפליקציה בחנות","חיפוש ודפדוף ב-Google Play",a.store,b.store),R("לחצו על קישור שלנו","פוסטים, קבוצות, ביו ומגזין",campN(a),campN(b))].concat(a.siteOnly!=null?[R("לחצו על כפתור ההתקנה באתר","בכניסה שלא באה מקישור שלנו",a.siteOnly,b.siteOnly),R("החנות לא מסרה מאיפה","",a.none,b.none)]:[],a.siteOnly!=null&&oth?[R("דרך אחרת","קישור בלי נושא, או רכב ששותף",othN(a),othN(b))]:[]);
 return tb5(["מקור","התקינו","שבוע קודם"],rows,["כל ההתקנות בישראל",n(a.all),n(b.all)])+(L.length?'<h4 class="h45">מהקישורים שלנו</h4>'+tb5(["קישור","התקינו"],(g.length>1?[["קבוצות פייסבוק",n(g.reduce((x,e)=>x+e[1],0))]]:g.map(e=>[nmG(e[0]),n(e[1])])).concat(o.map(e=>[e[0],n(e[1])])))+(g.length>1?det("קבוצות פייסבוק, פוסט אחר פוסט ("+n(g.length)+")",tb5(["פוסט","התקינו"],g.map(e=>[nmG(e[0]),n(e[1])]))):""):"")}
function stInst(C){const r=M(C,"installs"),a=w5(C,"inst"),G=qgoal(r),c=chgW(a),gv=r.tg||(G&&G.gv)||null,IN=M(C,"installedNow"),A28=M(C,"active28"),AS=C.W&&C.W.appSrc,A0=AS&&AS[0],cm=A0?campN(A0):0;
 let h=headS("inst",r.big,"התקנות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"inst")+"</span>",(c!=null?"<b>"+sgb(c)+"</b> מול השבוע הקודם.":"השבוע.")+(A0&&A0.all?" <b>"+n(cm)+"</b> באו מקישורים שלנו, <b>"+n(A0.store)+"</b> מצאו את האפליקציה בחנות.":""),wkL(C)+" התקנה היא פתיחה ראשונה של האפליקציה בישראל.");
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים",gv?"מול היעד של השבוע":"",wkbars(a,gv,null,{al:"התקנות בשבועות האחרונים"})):"")+card("o3","מאיפה הגיעו ההתקנות",wkS(C),instT(C)+drAll(r,/מאיפה הגיעו/)+det("מה סופרים, ואיך",evid(C,"installs")))+"</div>";
 h+='<div class="d-col">'+card("o2","על כמה מכשירים","",(IN?mrow(C,"installedNow",{sub:"הערכה, כולל הטלפונים שלך ושל הבודקים",vsub:esc(IN.unit||""),ev:IN.lines[0]?"<b>החשבון:</b> "+IN.lines[0]:""}):"")+(A28?mrow(C,"active28",{nm:"פעילים ב-28 ימים",sub:"פתחו את האפליקציה לפחות פעם אחת",vsub:"מכשירים",ev:A28.lines[0]||""}):""));
 return h+fresh(["גוגל אנליטיקס ו-Google Play",pulled(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
// "does a saved car bring people back": one question, the three windows side by side, and the two rules that are in force, each by its own name (strategy, 1.12)
function oqReturn(C){const R=C.W&&C.W.retWin,r7=M(C,"return7");if(!R)return "";
 const row=d=>{const o=R[d],nm=d+" ימים";if(!o||!o.s||!o.s.n||!o.ns||!o.ns.n)return "<tr><td>"+nm+'</td><td class="r" colspan="3">עוד לא עבר מספיק זמן</td></tr>';const x=retX(o),cell=q=>pc(q.back/q.n*100)+"<small>"+n(q.back)+" מתוך "+n(q.n)+"</small>";
  return "<tr><td>"+nm+'</td><td class="r">'+cell(o.s)+'</td><td class="r">'+cell(o.ns)+'</td><td class="r"><b>'+(x?xT(x.x):"-")+"</b>"+(x?"<small>"+retR(x)+"</small>":"")+(o.s.n<40?' <span class="early">מעט מקרים</span>':"")+"</td></tr>"};
 // the verdict reads the week (the window both rules are written for), then the month: is the whole range above 1
 const V=[7,30].map(d=>[d,retX(R[d])]).filter(e=>e[1]),sure=V.filter(e=>e[1].lo>1),verdict=!V.length?"":sure.length?"מי ששמר חוזר יותר: בתוך "+sure[0][0]+" ימים לפחות פי "+sure[0][1].lo.toFixed(2)+".":"עוד אין הוכחה שמי ששמר חוזר יותר: ההבדל קטן מטווח הטעות.";
 return '<div class="oq o2"><span class="q">שאלה פתוחה · אחראי: '+thr("אסטרטגיה")+'</span><h4>רכב שמור מחזיר אנשים?</h4><table class="tb rw"><tr><th>חזרו בתוך</th><th class="r">מי ששמרו</th><th class="r">מי שלא שמרו</th><th class="r">ההבדל</th></tr>'+[7,30,60].map(row).join("")+"</table>"+(verdict?"<p><b>"+verdict+"</b></p>":"")+'<p class="k-gn">מי ששמר רכב ביום ההתקנה, מול מי שבדק רכב ולא שמר באותו יום. מי ששמר רק אחר כך נשאר בקבוצה השנייה, כי הוא כבר חזר. «חזרו»: פתחו את האפליקציה שוב. מתחת להבדל, טווח הטעות. נספרים שבועות התקנה מ-'+dm(R.from||"2026-10-21")+", וכל חלון רק כשהוא נגמר.</p>"
  +"<p><b>תיק הרכב:</b> הכלל שלו (אושר שוב ב-6.12) הוא שמי ששמר חוזר בתוך 7 ימים לפחות פי 1.5."+(C.td<="2027-01-03"?" בתחילת ינואר ייבחן גם חלון של 30 ימים.":"")+"</p><p><b>אפליקציה לאייפון:</b> שווה לבנות כשמי ששמר חוזר פי 3 בתוך 7 ימים, וגם שליש מהבדיקות מגיעות מאייפון. ב-6.12 שני התנאים לא התקיימו."+(C.td<="2027-01-03"?" הבדיקה הבאה ב-3.1.2027.":"")+"</p>"+drAll(r7)+"</div>"}
// saves by the button that was pressed: this week, per 100 checks, the app beside the site
function doorTbl(C){const D=C.W&&C.W.sdoor;if(!D||!D.app[0].checks)return "";const K=[...new Set(Object.keys(D.app[0].save).concat(Object.keys(D.web[0].save)))],v=(p,k)=>D[p][0].save[k]||0,per=(p,x)=>D[p][0].checks?n1(x/D[p][0].checks*100):"-",tot=p=>K.reduce((x,k)=>x+v(p,k),0);
 return tb5(["הכפתור","באפליקציה","באתר"],K.filter(k=>v("app",k)||v("web",k)).sort((x,y)=>v("app",y)+v("web",y)-v("app",x)-v("web",x)).map(k=>[esc(DOOR_HE[k]||k),per("app",v("app",k)),per("web",v("web",k))]),["סך הכול",per("app",tot("app")),per("web",tot("web"))])+'<p class="k-gn">שמירות לכל 100 בדיקות, '+wkS(C)+".</p>"}
function stRet(C){const r=M(C,"d1"),G=qgoal(r),s1=M(C,"save1"),sv=M(C,"saves"),al=M(C,"alerts"),cur=r.lines.find(l=>/^הנוכחי: /.test(l));
 let h=headS("ret",r.big,"מהמשתמשים החדשים",G?gbar(G):"","מתוך מי שהתקין "+(r.pooled?"ב-4 שבועות":"בשבוע שנמדד")+(r.win?" ("+esc(r.win)+")":"")+", <b>"+r.big+"</b> פתחו את האפליקציה גם למחרת."+(G?" היעד "+G.txt+".":r.err90?" המספר האמיתי כנראה בין "+r.err90[0]+" ל-"+r.err90[1]+".":""),(r.pooled?"בשבוע אחד יש פחות מ-100 התקנות, ולכן נספרים 4 שבועות יחד. ":"")+"הנתון שלם רק שבוע אחרי ההתקנה. לשם השוואה, באפליקציות אנדרואיד חוזרים למחרת 20% עד 25%."+(cur?" השבוע הנוכחי, עוד לא שלם: "+cur.replace(/^הנוכחי: /,"")+".":""));
 const dt=doorTbl(C);
 let rows=(s1?mrow(C,"save1",{sub:s1.tt?esc(s1.tt):"מתוך כל מי שהתקין"}):"")+(sv?mrow(C,"saves",{sub:[sv.lines[0],sv.gl?esc(sv.gl):""].filter(Boolean).join(" · ")}):"");
 if(al&&al.sent!=null)rows+=irow("התראות לטלפון על רכב שמור",al.sent?n(al.sent)+(al.sent===1?" נשלחה":" נשלחו")+" ב-4 שבועות: "+al.kinds.map(k=>esc(k[0])+" "+n(k[1])).join(", "):"עוד לא נשלחו ב-4 השבועות האחרונים",al.sent?n(al.opened)+(al.opened===1?" נפתחה":" נפתחו"):"-",al.sent&&al.opened<=al.sent?"מתוך "+n(al.sent):"",al.sent&&al.sent<30?'<span class="tg"><span class="early">אחוז יחושב מ-30 התראות</span></span>':"",evid(C,"alerts"));
 h+='<section class="d-dr"><div class="d-col">'+card("o1","מה מחזיר אנשים","",rows+(dt?det("שמירות לפי כפתור",dt):""))+"</div><div class=\"d-col\">"+oqReturn(C);
 return h+fresh(["גוגל אנליטיקס","חזרה למחרת מחושבת פעם בשבוע","אחראי: "+thr("מוצר")])+"</div></section>"}
function stShare(C){const r=M(C,"shares"),a=w5(C,"share"),G=qgoal(r),so=M(C,"shareOpen"),dep=/תלוי בשינוי במוצר/.test(r.tt||"");
 let h=headS("share",r.big,r.v==null?r.unit||"":"ל-100 בדיקות",(G?gbar(G):"")+'<span class="cmp">'+wchip(C,"share")+"</span>",r.lines.filter(l=>/^(השבוע:|נכנסו מקישור|גוגל אנליטיקס לא ענה)/.test(l)).concat(r.v==null&&r.s==="early"?["עוד מעט מדי בדיקות כדי לחשב כמה שיתופים יש לכל 100"]:[]).join(". ")+".",wkL(C)+(G&&dep?" היעד תלוי בשינוי במוצר.":""));
 h+='<section class="d-dr"><div class="d-col">'+(a?card("o1","חמשת השבועות האחרונים","שיתופים לכל 100 בדיקות",wkbars(a,G&&G.gv,f1,{al:"שיתופים לכל 100 בדיקות בשבועות האחרונים"})):"")+card("o3","קישורים ששותפו והביאו אנשים",wkS(C),drh(r,/קישורים ששותפו/)+det("מה סופרים, ואיך",evid(C,"shares")))+"</div>";
 h+='<div class="d-col">'+(so&&so.s!=="nodata"?'<div class="oq o2"><span class="q">שאלה פתוחה · אחראי: '+thr("מוצר")+"</span><h4>איפה נשבר השיתוף?</h4><p><b>"+so.big+"</b> "+esc(so.unit||"")+". "+(so.lines[0]||"")+".</p>"+(so.read?"<p>"+so.read+"</p>":"")+drh(so,/שלבי/)+det("מה סופרים, ואיך",evid(C,"shareOpen"))+"</div>":"");
 return h+fresh([srcW(C),pulled(C),"אחראי: "+thr("שיווק")])+"</div></section>"}
// why checks failed this week: real failures apart from a number that is in no register (not a failure) and a phone without a network
function failsCard(C){const F=C.W&&C.W.fails,fk=F?F[0]:null,fp=F&&F[1]||{};if(!fk)return "";const T=["source_down","offline","net_err","js_err"].filter(k=>fk[k]||fp[k]),O=Object.keys(fk).filter(k=>["source_down","offline","net_err","js_err","not_found","devoff"].indexOf(k)<0&&fk[k]),row=(k,nm,sub)=>irow(nm,sub,n(fk[k]||0),"בשבוע הקודם "+n(fp[k]||0));
 return card("o3","בדיקות בלי תוצאה, לפי סיבה",wkS(C),T.map(k=>row(k,esc(KIND[k]||k),"נחשב כשל")).join("")+(fk.not_found||fp.not_found?row("not_found","מספר שלא נמצא במאגר","טעות הקלדה, רכב חדש שעוד לא נכנס, או רכב שלא מתפרסם. לא נחשב כשל."):"")+(fk.devoff||fp.devoff?row("devoff","הטלפון היה בלי רשת","לא נחשב כשל"):"")+O.map(k=>row(k,esc(KIND[k]||k),"")).join("")||'<p class="d-none">כל הבדיקות קיבלו תוצאה.</p>')}
function stHealth(C){const hl=M(C,"health"),q=qsc(hl.s),ra=M(C,"rating"),st=M(C,"store"),au=M(C,"auto"),bo=M(C,"bots"),a24=M(C,"alerts24"),RA=C.d.rating,sl=M(C,"slow"),LH=C.LG&&C.LG.items?C.LG.items.filter(i=>i.t==="health"&&i.v!=null&&!HREG[i.k]):[];
 const lm=ra&&ra.v!=null&&RA?Math.max(0,60-RA.n):0,last=ra&&ra.lines.find(l=>/^נתון אחרון/.test(l));
 let h=headS("health",hl.big,hl.unit||"",TAGS[q]?'<span class="tag '+q+' t0">'+TAGS[q][1]+"</span>":"",[hl.lines[0],hl.prev?"בשבוע הקודם "+hl.prev:"",hl.tt?esc(hl.tt):""].filter(Boolean).join(". ")+".",wkL(C)+" מספר שלא נמצא במאגר לא נחשב כשל.");
 h+='<section class="d-dr"><div class="d-col">'+card("o1","השירות למשתמשים","",mrow(C,"health",{nm:"בדיקות שקיבלו תשובה",sub:hl.tt?esc(hl.tt):"",nodrill:1})+mrow(C,"slow",{nm:"בדיקות איטיות",sub:"יותר מ-5 שניות"+(sl&&sl.tt?" · "+esc(sl.tt):"")})+mrow(C,"crashes",{nm:"קריסות של האפליקציה"})
   +(st?mrow(C,"store",{nm:"האפליקציה בחנות",sub:(C.live&&!C.nxt?st.lines.slice(1):st.lines).filter(Boolean).join(" · ")||st.lines[0]||"",vsub:C.live?"זמינה לכולם":C.GP.gone?"":esc(st.w||st.unit||"")}):"")+(ra?mrow(C,"rating",{nm:"דירוג בחנות",sub:[ra.lines[0],"התנאי ל-31.3: 4.5 ומעלה מ-60 דירוגים"].filter(Boolean).join(" · "),vsub:lm?"חסרים "+n(lm):ra.s==="ok"?"עומד בתנאי":ra.s==="warn"||ra.s==="bad"?"לא עומד בתנאי":"",extra:last?'<span class="tg"><span class="ptag">'+last+"</span></span>":""}):"")
   +(LH.length?det("עוד מדדי בריאות",'<div class="qsubs"><div class="sb">'+LH.map(i=>lgRow(C,i)).join("")+"</div></div>"):""))+failsCard(C)+"</div>";
 h+='<div class="d-col">'+card("o2","מאחורי הקלעים","",alertsRow(C)+botsRow(C)+(au&&au.s!=="nodata"?sr("nt","שינויים אוטומטיים: "+au.big+" "+esc(au.unit||""),au.lines[1]||""):"")+drAll(a24)+drAll(bo)+drAll(au))+card("o4","מאיפה מגיעים המספרים","",srcs(C));
 return h+fresh([srcW(C),"לוח הבוטים: כל חצי שעה","אחראים: "+thr("נתונים")+", "+thr("תפעול")])+"</div></section>"}
// the sources of the screen: what answered, what did not and why, in words
const failT=t=>TOUT.test(t||"")?"לא ענה בזמן":/429|quota|מכסת|Exhausted/i.test(t||"")?"גוגל הגביל זמנית את מספר הבקשות":/\b40[13]\b|permission/i.test(t||"")?"אין הרשאה לקרוא":"לא התקבל";
function srcs(C){const d=C.d,PS=C.PS,ms=miss(C),W=C.W,ok=W&&W.okAt,row=(t,a,b)=>irow(t,a,b);
 return (ms.length?ms.map(x=>irow(x[0],"הנתון "+failT(x[1])+". ננסה שוב בדקות הקרובות",'<span class="early">חסר</span>')).join(""):irow("כל המקורות ענו",ok?"המספרים של השבוע הגיעו ב-"+hm(ok):"","✓"))
  +(PS?row("Google Play","הנתון האחרון: "+dm(PS.last),"✓"):"")+(d.release&&d.release.ok?row("Play Console","מצב הגרסאות בחנות","✓"):"")
  +(d.gaTz&&d.gaTz.ok&&d.gaTz.tz!=="Asia/Jerusalem"?row("אזור הזמן של גוגל אנליטיקס","לא שעון ישראל, ולכן ימים נחתכים בשעה אחרת",esc(d.gaTz.tz||"")):"")}
// the road to 31.3: the three conditions with their evidence, the weeks against the two lines, the open experiment, and what else is counted on the way to income
function stMoney(C){const D=gateD(C),g=D.g,ra=D.ra,R=D.R,p=g&&D.cur!=null?D.cur/g.go*100:null,a=w5(C,"check"),fc=C.LG&&C.LG.fc&&C.LG.fc.checks,ld=M(C,"leads"),sb=M(C,"subs"),nt=needT({road:(M(C,"checks")||{}).road});
 const cond=(st,t,sub,val,vsub,pb,tag)=>'<div class="irow"><span class="nm cn"><span class="sd '+SD[st][0]+'" aria-hidden="true">'+SD[st][1]+"</span><span>"+t+"<small>"+sub+'</small></span></span><span class="vl">'+val+(vsub?"<small>"+vsub+"</small>":"")+"</span>"+(pb?'<span class="tg">'+pb+"</span>":"")+(tag?'<span class="tg k-gn">'+tag+"</span>":"")+"</div>";
 const dn=D.days;let h=headS("money",dn==null?"-":dn>1?n(dn):dn===1?"מחר":dn===0?"היום":D.dt,dn==null||dn>1?"ימים עד ההכרעה":"יום ההכרעה","",(dn<0?"ב-"+D.dt+" הייתה ההכרעה אם ממשיכים או משנים כיוון":(dn===0?"היום":"ב-"+D.dt)+" מחליטים אם ממשיכים או משנים כיוון")+", לפי שלושה תנאים."+(g&&D.cur!=null?" בדיקות הרכב: <b>"+n(D.cur)+"</b> "+D.wk+", "+gst(D)+".":""),"התנאים נקבעו ב-19.11 וב-20.11.");
 h+='<section class="d-dr"><div class="d-col">'+card("o1","שלושת התנאים","",
   (g?cond(p>=100?"ok":"nt",n(g.go)+" בדיקות רכב בשבוע","ממשיכים מ-"+n(g.go)+". מתחת ל-"+n(g.turn)+" משנים כיוון, ובאמצע בוחנים מחדש."+(C.LG.gw?(D.over?" נספר":" ייספר")+" השבוע "+rng([C.LG.gw,addD(C.LG.gw,6)]):""),D.cur!=null?n(D.cur):"-",p!=null?(D.over?"בשבוע שנספר, ":"השבוע, ")+n(p)+"% מהדרך":"",pbar(p,p>=100)):"")
   +cond(R&&R.ils>0?(R.y&&R.ils>=R.y?"ok":"nt"):"bad",revN,(R&&R.y?"כ-"+n(R.y)+" ₪ בחודש":"הסכום החודשי שקבעת")+", מתשלומי סוחרים או מעמלות שותפים. פרסום לא נספר",R?n(R.ils>0?R.ils:0)+" ₪":"-",R&&R.ils>0?"בחודש":R?"עוד לא התחיל":"עוד לא נרשם",R&&R.ils>0&&R.y?pbar(R.ils/R.y*100,R.ils>=R.y):"",R?[R.keys!=null?"קודי עסק שנשלחו: "+n(R.keys):"",R.active!=null?"סוחרים פעילים השבוע: "+n(R.active):"","משלמים: "+n(R.paying||0)].filter(Boolean).join(", ")+(R.note?"<br>"+esc(R.note):""):"")
   +cond(ra&&ra.avg>=4.5&&ra.n>=60?"ok":"nt","דירוג 4.5 ומעלה, מ-60 דירוגים",ra?(ra.avg>=4.5?"הדירוג עומד בתנאי":"הדירוג מתחת ל-4.5")+(ra.n<60?". חסרים "+n(60-ra.n)+" דירוגים":""):"הדירוגים לא הגיעו עכשיו מ-Google Play",ra?gF("stars",ra.avg):"-",ra?n(ra.n)+" דירוגים":"",ra?pbar(ra.n/60*100,ra.n>=60&&ra.avg>=4.5):""));
 if(a&&g)h+=card("o3","בדיקות רכב בשבוע, מול שני הקווים","",wkbars(a,g.go,null,{gl:"ממשיכים",g2:g.turn,g2l:"משנים כיוון",gut:104,al:"בדיקות רכב בשבועות האחרונים"})+(nt?'<p class="k-gn">'+nt+"; 5% עד 7% בשבוע נחשב קצב טוב לחברה צעירה, ו-10% יוצא דופן.</p>":"")+(fcT(C,D.dt)?'<p class="k-gn">'+fcT(C,D.dt)+"</p>":""));
 h+='</div><div class="d-col">';
 h+=card("o4","מה עוד נספר בדרך להכנסה","",(ld?mrow(C,"leads",{sub:[ld.lines[1],esc(ld.win||"")].filter(Boolean).join(" · "),vsub:""}):"")+(sb?mrow(C,"subs",{sub:[sb.gl?esc(sb.gl):"",esc(sb.win||"")].filter(Boolean).join(" · "),vsub:""}):""));
 return h+fresh(["התנאים: החלטות 19.11 ו-20.11","אחראי: "+thr("אסטרטגיה")])+"</div></section>"}
// a station today: only what is really counted today, against yesterday at the same hour
function stToday(C,g){const s=QS[g],tm=asT(C),o=C.d.online,wk='<p class="d-none"><a class="more" href="'+href({w:"week"})+'" data-w="week">לראות את השבוע ‹</a></p>',M30="ב-30 הדקות האחרונות";
 if(g==="health"){const hl=M(C,"health"),cr=M(C,"crashes"),f=hl&&hl.today?num0(hl.today.big):null,c=cr&&cr.today?num0(cr.today.big):null;
  return headS(g,f!=null?n(f):"-",f===1?"בדיקה לא הצליחה היום":"בדיקות לא הצליחו היום","",(f?"מכל הסיבות, גם מספר שלא נמצא במאגר. ":"")+(c!=null?"קריסות היום: <b>"+n(c)+"</b>.":""),"היום, עד "+tm+". הסיבה של כל כשל, ואחוז הבדיקות שקיבלו תשובה, מחושבים על שבוע שלם.")
   +'<section class="d-dr"><div class="d-col">'+card("o1","עכשיו","",irow("בדיקות שלא הצליחו",M30,n(C.rt("lookup_failed")))+irow("קריסות",M30,n(C.rt("app_exception")))+storeRow(C))+'</div><div class="d-col">'+card("o2","מאחורי הקלעים","",alertsRow(C)+botsRow(C)+wk)+"</div></section>"}
 // coming back is counted on whole groups of installs: today has no number of its own, so the last one there is stands here
 if(!s.ser){const r=M(C,s.key);return headS(g,r.big,s.u||r.unit||"","","חזרה למחרת נמדדת על קבוצת התקנות שלמה, ולכן אין לה מספר להיום.","המספר האחרון שיש"+(r.win?": מי שהתקין "+(r.pooled?"ב-4 השבועות ":"בשבוע ")+esc(r.win):"")+".")+'<section class="d-dr"><div class="d-col">'+card("o1","להיום","",'<p class="d-none">מה שכן רואים היום: בדיקות, כניסות, התקנות ושיתופים, מול אתמול באותה שעה.</p><p class="d-none"><a class="more" href="?v=home&amp;w=today" data-go="home||today">למסך של היום ‹</a></p>'+wk)+"</div></section>"}
 const tN=tnow(C,s.ser),Y=yst(C,s.ser),yf=C.yfull(s.ser),ch=cumH(C,s.ser,tN,"big-cum"),un={visit:"כניסות",check:"בדיקות",inst:"התקנות",share:"שיתופים"}[g],ev30={visit:"web_visit",check:"car_lookup",inst:"first_open",share:"share"}[g];
 let h=headS(g,tN!=null?(g==="inst"&&C.instTodayMin&&tN>0?'<small class="atl">לפחות</small> ':"")+n(tN):"-",un,Y&&tN!=null?'<span class="cmp"><span class="chip nt">'+sgn(tN-Y.same)+"</span></span>":"",Y?"אתמול באותה שעה: <b>"+n(Y.same)+"</b>. אתמול, יום שלם: <b>"+n(Y.full)+"</b>."+(tN!=null?wkndT(C,un):""):yf!=null?"אתמול, יום שלם: <b>"+n(yf)+"</b>.":"עוד אין נתון להיום.","היום, עד "+tm+".");
 h+='<section class="d-dr"><div class="d-col">'+(ch?card("o1","היום מול אתמול, שעה אחר שעה","מצטבר",ch):"")+"</div>";
 h+='<div class="d-col">'+card("o2","עכשיו","",irow(un,M30,n(C.rt(ev30)))+(o?irow("מחוברים עכשיו",n(o.app||0)+" באפליקציה, "+n(o.web||0)+" באתר",n((o.app||0)+(o.web||0))):""))
  +card("o3","מה עוד לא ידוע על היום","",'<p class="d-none">'+{check:LATE+"</p><p class=\"d-none\">כמה מהבדיקות באפליקציה וכמה באתר, ומאיפה הגיעה כל בדיקה: גוגל אנליטיקס מוסר רק מחר.",visit:"מאיפה הגיעה כל כניסה: גוגל אנליטיקס מוסר רק מחר.",inst:"מאיפה הגיעה כל התקנה: גוגל אנליטיקס מוסר רק מחר, ו-Google Play מוסר באיחור של כמה ימים.",share:LATE+"</p><p class=\"d-none\">כמה שיתופים יש לכל 100 בדיקות: מחושב על שבוע שלם."}[g]+"</p>"+wk);
 return h+fresh(["ספירה חיה: כל 10 דקות","אתמול לפי שעה: גוגל אנליטיקס, והשעה הנוכחית היא הערכה","אחראי: "+thr("מדידה")])+"</div></section>"}
// a station over 28 days: its number, the four weeks inside the month, and its parts (a part counted only by the week says so)
function stMonth(C,g){const s=QS[g],t=tmo(C,s.key),a=t?w4(C,g):null,r0=M(C,s.key),wk='<p class="d-none"><a class="more" href="'+href({w:"week"})+'" data-w="week">לראות את השבוע ‹</a></p>';
 // a number that has no 28-day count says which days it does stand for
 const wn=r=>{const x=r.win||"";return /^(עכשיו|היום|מאז ההשקה)$/.test(x)?(x==="מאז ההשקה"?x:"המצב עכשיו"):x===wkS(C)?"שבוע: "+esc(x):(r.pooled?"4 שבועות יחד: ":"")+esc(x)};
 const row=id=>{const r=M(C,id);if(!r||(r.s==="nodata"&&r.big==="-"))return "";const m=tmo(C,id),nm=(ROWN[id]||r.name).replace(/ בשבוע$/,""),un=(m||r).unit||"";return irow(esc(nm),m?esc(m.lines[0]||""):'<span class="ptag">'+wn(r)+"</span>",(m||r).big,un&&nm.indexOf(un)>=0?"":esc(un),"",evid(C,id))};
 const h=t?headS(g,t.big,t.unit||s.u||"","",(was28(C,g)?"<b>"+was28(C,g)+"</b>. ":"")+(t.lines.length?t.lines.map(l=>esc(l)).join(". ")+".":""),w28(C)+".")
  :headS(g,r0.big,s.u||r0.unit||"","",s.ser?"המספר של 28 הימים לא הגיע עכשיו.":g==="ret"?"חזרה למחרת נמדדת על קבוצת התקנות שלמה, ולכן אין לה מספר ל-28 ימים.":"«"+esc(s.name)+"» נמדד על שבוע שלם, ולכן אין לו מספר ל-28 ימים.",s.ser?w28(C)+".":"המספר האחרון שיש"+(r0.win?": "+(r0.pooled?"4 שבועות יחד, ":"")+esc(r0.win):"")+".");
 const L=card("o2",a?"עוד בתחנה":"המספרים בתחנה","",sIds(C,g).map(row).join("")),E=card("o3","מה סופרים, ואיך","",evid(C,s.key)+(t?"":wk))+fresh(["גוגל אנליטיקס"+(mwin(C)?", "+mwin(C):""),pulled(C)]);
 return h+'<section class="d-dr"><div class="d-col">'+(a?card("o1","ארבעת השבועות שבתוך החודש","",wkbars(a,null,s.per?f1:n,{al:esc(s.name)+" בארבעת השבועות"}))+E:L)+'</div><div class="d-col">'+(a?L:E)+"</div></section>"}
const STW={visit:stVisit,check:stCheck,inst:stInst,ret:stRet,share:stShare,health:stHealth,money:stMoney};
function renderStation(C,g){const s=QS[g],r=M(C,s.key);if(!r)return '<div class="d-home d-st">'+crumb(s.name)+'<p class="qnote">אין נתון.</p></div>';
 const ms=missSt(C,g);return '<div class="d-home d-st">'+crumb(s.name)+(ms.length?'<p class="wstrip ms"><b>!</b><span>'+missT(ms)+"</span></p>":"")+(g==="money"?stMoney(C):TD()?stToday(C,g):MO()?stMonth(C,g):STW[g](C))+"</div>"}
// ---- who is online now: the number, the app and the site apart, the last 30 minutes minute by minute, what was done in them, and today so far
const EV5={car_lookup:"בדיקות רכב",web_visit:"כניסות לאתר",first_open:"התקנות חדשות",share:"שיתופים",car_save:"שמירות רכב",link_landing:"הגיעו מקישור שלנו",lookup_failed:"בדיקות שלא הצליחו"};
function renderLive(C){const d=C.d,o=d.online,k=o?(o.app||0)+(o.web||0):null,tm=asT(C),ev=(d.events||[]).filter(e=>e[1]>0&&!AUTO[e[0]]&&(EV5[e[0]]||N[e[0]])).slice(0,9),td=[["car_lookup","בדיקות רכב"],["web_visit","כניסות לאתר"],["first_open","התקנות חדשות"],["share","שיתופים"]],mh=minsH(C,"b");
 let h='<div class="d-home d-st">'+crumb("מחוברים עכשיו")+'<section class="lv-grid"><div class="d-stack"><div class="d-card lv-big"><h3 class="d-h"><span class="lvh"><i class="pulse"></i>מחוברים עכשיו</span></h3><span class="n" data-onl="k">'+(o?n(k):"-")+"</span>"
  +(o?'<div class="split" data-onl-split="1"><i style="width:'+(k?o.app/k*100:0).toFixed(1)+'%;background:var(--link)"></i><i style="width:'+(k?o.web/k*100:0).toFixed(1)+'%;background:var(--bm)"></i></div><div class="split-l"><span><b data-onl="app">'+n(o.app||0)+'</b> באפליקציה</span><span><b data-onl="web">'+n(o.web||0)+"</b> באתר</span></div>":"")
  +'<p class="d-fresh">מי שהיה פעיל ב-5 הדקות האחרונות, לפי גוגל אנליטיקס. מתעדכן כל חצי דקה. באפליקציה זו הערכה: חלק מהטלפונים מדווחים באיחור.</p></div>';
 h+='<div class="d-card d-lc"><h3 class="d-h">היום עד עכשיו <small>עד '+tm+'</small></h3><div class="ev5">'+td.map(x=>{const v=tnow(C,x[0]);return "<span>"+x[1]+"</span><b>"+(v==null?"-":(x[0]==="first_open"&&C.instTodayMin?"לפחות ":"")+n(v))+"</b>"}).join("")+'</div><a class="more" href="?v=home&amp;w=today" data-go="home||today">למסך של היום ‹</a></div></div>';
 h+='<div class="d-stack"><div class="d-card d-lc"><h3 class="d-h">30 הדקות האחרונות, דקה אחר דקה</h3>'+(mh?mh+'<div class="lg5 sq"><span><i></i>אפליקציה</span><span><i class="w"></i>אתר</span></div>':'<p class="d-none">הפירוט לפי דקה עוד לא הגיע.</p>')+"</div>";
 h+='<div class="d-card d-lc"><h3 class="d-h">מה עשו ב-30 הדקות האחרונות</h3>'+(ev.length?'<div class="ev5">'+ev.map(e=>"<span>"+(EV5[e[0]]||N[e[0]])+"</span><b>"+n(e[1])+"</b>").join("")+"</div>":'<p class="d-none">'+(d.events?"לא נרשמה פעולה ב-30 הדקות האחרונות.":"הנתון עוד לא הגיע.")+"</p>")+"</div></div></section>";
 return h+"</div>"}
// ---- what waits for Dudu: now, soon, and what was closed lately (so that what he did shows as recorded)
// a time written in a thread in UTC is read here in Israel
const ilT=(t,at)=>String(t||"").replace(/(\d{1,2}):(\d{2})(:\d{2})? ?UTC/g,(m,h,i)=>{const d=new Date((at?ild(at):today())+"T"+h.padStart(2,"0")+":"+i+":00Z");return isNaN(d)?m:d.toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"})});
function renderTasks(C){const Cl=C.d.cal,td=C.td,sy=Cl&&Cl.sync?hm(Cl.sync):"",days=x=>between(td,x);
 const gcal=o=>{const st=o.d.replace(/-/g,"")+(o.t?"T"+o.t.replace(":","")+"00":""),en=o.t?(()=>{const m=+o.t.slice(0,2)*60+ +o.t.slice(3)+30;return o.d.replace(/-/g,"")+"T"+String(Math.floor(m/60)%24).padStart(2,"0")+String(m%60).padStart(2,"0")+"00"})():addD(o.d,1).replace(/-/g,"");
  return "https://calendar.google.com/calendar/render?action=TEMPLATE&text="+encodeURIComponent("לוחית: "+o.what)+"&dates="+st+"/"+en+"&ctz=Asia/Jerusalem&details="+encodeURIComponent((o.ask?o.ask+" ":"")+"https://luchit.app/live")};
 const all=Cl?[...(Cl.open||[]),...dated(C)]:[],mine=all.filter(o=>o.me&&o.id&&(JUST.has(o.id)||!C.done[o.id]&&!C.acts[o.id])).sort((x,y)=>(x.d||"0")+(x.t||"")<(y.d||"0")+(y.t||"")?-1:1),fin=all.filter(o=>o.me&&o.id&&!JUST.has(o.id)&&(C.done[o.id]||C.acts[o.id]));
 const gps=C.LG&&C.LG.props?C.LG.props.map(p=>{const i=lgItem(C,p.k);return {id:p.id,gp:1,owner:i?i.owner:"",what:"להוריד את היעד של «"+p.name+"» מ-"+gF(p.u,i&&i.now!=null?i.now:p.from)+" ל-"+gF(p.u,i&&i.now!=null&&p.from?i.now*p.to/p.from:p.to)+"?",ask:p.why+". «מאשר» מוריד אותו, «להשאיר» משאיר כמו שהוא. כל תשובה נרשמת ביומן היעדים.",opts:["מאשר","להשאיר"]}}):[];
 const now=gps.filter(o=>!C.acts[o.id]||JUST.has(o.id)).concat(mine.filter(o=>due(C,o))),soon=mine.filter(o=>!due(C,o)),gfin=gps.filter(o=>C.acts[o.id]&&!JUST.has(o.id)),wait=o=>/^wait-/.test(o.id||"");
 const okD=x=>{const t=Date.parse(x+"T12:00:00Z");return isFinite(t)&&new Date(t).toISOString().slice(0,10)===x};
 const since=o=>{if(o.d)return "";const sv=typeof o.since==="string"?o.since:"";
  if(/T/.test(sv)&&isFinite(Date.parse(sv))){const t=hm(sv),p=t.split(" ");return "מחכה מ"+(p.length>1?"-"+p[0]:"היום, "+t)}
  const m=/-(\d\d)(\d\d)$/.exec(o.id||""),y=+td.slice(0,4),day=/^\d{4}-\d\d-\d\d$/.test(sv)&&okD(sv)?sv:m&&wait(o)?[y,y-1].map(k=>k+"-"+m[2]+"-"+m[1]).find(x=>okD(x)&&x<=td)||"":"";
  return !day||day>td?"":"מחכה מ"+(day===td?"היום":"-"+dm(day))};
 const lbl=o=>{if(!o.d)return "עכשיו";const x=new Date(o.d+"T12:00:00Z"),k=days(o.d);if(k<0)return "היה ל-"+dm(o.d);return (k===0?"היום":k===1?"מחר":"יום "+DAYN[x.getUTCDay()]+" "+dmB(k,o.d))+(o.t?" "+o.t:"")};
 const perr=o=>PERR.has(o.id)?'<span class="er">לא נשמר. אפשר ללחוץ שוב</span>':"",shut=o=>C.done[o.id]||C.acts[o.id];
 const dn=o=>{const a=C.acts[o.id];return '<div class="tk done"><span class="w"><b>'+esc(o.what)+"</b><small>"+(a?"ענית: "+esc(a.c)+" · נרשם "+hm(a.at):"סימנת שבוצע")+'</small></span><span class="bt"><button type="button" class="btn sec" '+(a?"data-unact":"data-undo")+'="'+o.id+'">ביטול</button>'+perr(o)+"</span></div>"};
 const btns=(o,nw)=>{const opts=Array.isArray(o.opts)?o.opts:[],dec=o.gp||opts.length>0;
  return (dec?(opts.map((x,i)=>'<button type="button" class="btn sec" data-act="'+o.id+'" data-c="'+esc(x)+'">'+esc(x)+"</button>").join("")+(o.gp?"":'<button type="button" class="btn sec" data-done="'+o.id+'">✓ בוצע</button>')):'<button type="button" class="btn'+(nw?"":" sec")+'" data-done="'+o.id+'">✓ בוצע</button>')
   +(o.d?'<a href="'+gcal(o)+'" target="_blank" rel="noopener">ליומן</a>':"")+perr(o)};
 const tk=o=>shut(o)?dn(o):'<div class="tk"><span class="dt'+(due(C,o)?" now":"")+'">'+lbl(o)+'</span><span class="w"><b>'+esc(o.what)+"</b><small>"+[o.owner?"בשרשור «"+esc(thr(o.owner))+"»":"",since(o)].filter(Boolean).join(" · ")+"</small>"+(o.ask?'<small class="ask">'+esc(o.ask)+"</small>":"")+'</span><span class="bt">'+btns(o,due(C,o))+"</span></div>";
 const nw=now.filter(o=>!shut(o)).length;
 let h='<div class="d-home d-tasks">'+crumb("מחכה לך")+'<section class="d-card d-lc"><h2>מחכה לך עכשיו'+(nw?" <small>"+(nw===1?"דבר אחד":n(nw)+" דברים")+"</small>":"")+"</h2>"+(!Cl?'<p class="d-none">היומן לא הגיע עכשיו. ננסה שוב בדקות הקרובות.</p>':now.length?now.map(tk).join(""):'<p class="d-none">שום דבר לא מחכה לך עכשיו.</p>')
  +'<p class="d-fresh">מסונכרן עם השרשורים: מה שביקשו ממך שם מופיע כאן, ומה שענית עליו שם יורד מכאן.'+(sy?" עודכן "+sy+".":"")+"</p></section>";
 if(Cl)h+='<section class="d-card d-lc"><h3 class="d-h">בקרוב <small>'+(soon.length?(soon.length===1?"דבר אחד עם תאריך":n(soon.length)+" דברים עם תאריך"):"")+"</small></h3>"+(soon.length?soon.slice(0,5).map(tk).join("")+(soon.length>5?det("עוד "+n(soon.length-5),soon.slice(5).map(tk).join("")):""):'<p class="d-none">אין דבר עם תאריך שמחכה לך.</p>')+"</section>";
 const ar=Cl&&Cl.arch||[];
 if(fin.length||gfin.length||ar.length)h+='<section class="d-card d-lc"><h3 class="d-h">נסגר לאחרונה</h3>'+gfin.concat(fin).map(o=>{const a=C.acts[o.id];return '<div class="tk done"><span class="w"><b>'+esc(o.what)+"</b><small>"+(a?"ענית: "+esc(a.c)+" · נרשם "+hm(a.at):"סימנת שבוצע")+'</small></span><span class="bt"><button type="button" class="btn sec" '+(a?"data-unact":"data-undo")+'="'+o.id+'">ביטול</button></span></div>'}).join("")
  +ar.map(a=>'<div class="tk done"><span class="w"><b>'+esc(a.what)+"</b>"+(/^[^A-Za-z]*[א-ת]/.test(a.why||"")?"<small>"+esc(ilT(a.why,a.at))+"</small>":"")+'</span><span class="dn">✓ '+(a.at?dm(ild(a.at)):"")+"</span></div>").join("")+"</section>";
 const it=Cl?(Cl.items||[]).filter(o=>!o.me&&o.d>=td&&o.d<=addD(td,14)&&!C.done[o.id]&&!due(C,o)).sort((x,y)=>(x.d+(x.t||"99"))<(y.d+(y.t||"99"))?-1:1):[],wk=(Cl&&Cl.weekly)||[];
 if(it.length||wk.length)h+='<section class="d-card d-lc"><h3 class="d-h">מה נעשה בלי לערב אותך</h3>'+(it.length?det("בשבועיים הקרובים ("+n(it.length)+")",'<ul class="kv">'+it.map(o=>"<li><span>"+esc(o.what)+"<small>"+esc(o.owner||"")+'</small></span><b class="rt">'+whenL(C,o)+"</b></li>").join("")+"</ul>"):"")
  +(wk.length?det("קבוע, כל שבוע ("+n(wk.length)+")",'<ul class="kv">'+wk.map(o=>"<li><span>"+esc(o.what)+"<small>"+esc(o.owner||"")+'</small></span><b class="rt">'+esc(o.when)+"</b></li>").join("")+"</ul>"):"")+"</section>";
 return h+(Cl?pubCard(C):"")+"</div>"}
// the state in the address: v = the lens (ceo, a division or a department), w = the window, m = an open metric
const S={v:NEW?"home":"ceo",w:"week",m:null,g:null};
const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
// ---- a period of Dudu's choosing (21.12.2026: "תאריכים מותאמים אישית וגם מתחילת הזמן"): two dates, or a ready period. ?w=rng&f=&t= keeps it in the address.
// The numbers come from /live/range (GA4, whole days to yesterday), each against the same number of days just before it.
const RG={key:"",busy:false,d:null,err:""};
const yday=()=>addD(today(),-1),dmy=s=>dm(s)+"."+String(s).slice(0,4),okD=s=>/^\d{4}-\d{2}-\d{2}$/.test(s||"");
function rgFix(){const y=yday();if(!okD(S.f))S.f=SITE_FROM;if(!okD(S.t))S.t=y;if(S.f<SITE_FROM)S.f=SITE_FROM;if(S.t>y)S.t=y;if(S.f>S.t){const x=S.f;S.f=S.t;S.t=x}}
function rgPre(){const y=yday(),m1=today().slice(0,8)+"01",pe=addD(m1,-1),cl=a=>a<SITE_FROM?SITE_FROM:a;
 return [["מתחילת הזמן",SITE_FROM,y],["החודש הזה",m1,y],["החודש הקודם",pe.slice(0,8)+"01",pe],["30 ימים",addD(y,-29),y],["90 ימים",addD(y,-89),y]].map(p=>[p[0],cl(p[1]),p[2]]).filter((p,i,a)=>p[1]<=p[2]&&a.findIndex(q=>q[1]===p[1]&&q[2]===p[2])===i)}
async function loadRange(){const k=S.f+"|"+S.t;if(RG.busy)return;RG.busy=true;if(RG.key!==k)RG.d=null;RG.key=k;RG.err="";RG.at=Date.now();
 try{const r=await fetch("/live/range?f="+S.f+"&t="+S.t,{cache:"no-store",signal:AbortSignal.timeout?AbortSignal.timeout(45e3):undefined});const j=await r.json().catch(()=>null);if(!r.ok||!j||j.error)throw (j&&j.error)||r.status;RG.d=j}
 catch(e){RG.err=String(e&&e.message||e)}
 RG.busy=false;if(S.w==="rng")render()}
// buckets for the chart: a day each up to 60 days, then weeks that end on the last day, then months
function rgBuckets(d){const ds=[];for(let x=d.f;x<=d.t;x=addD(x,1))ds.push(x);const v=x=>d.daily[x]||[0,0,0,0];
 if(ds.length<=60)return {u:"day",b:ds.map(x=>({l:dm(x),k:[x],o:v(x)}))};
 const sum=k=>k.reduce((a,x)=>{const o=v(x);return a.map((y,i)=>y+o[i])},[0,0,0,0]);
 if(ds.length<=200){const b=[];for(let e=ds.length;e>0;e-=7){const k=ds.slice(Math.max(0,e-7),e);b.unshift({l:dm(k[k.length-1])+(k.length<7?"*":""),k,o:sum(k)})}return {u:"week",b}}
 const by={};ds.forEach(x=>(by[x.slice(0,7)]||=[]).push(x));return {u:"month",b:Object.keys(by).sort().map(m=>({l:mname(m+"-01").slice(0,3)+"׳ "+m.slice(2,4),k:by[m],o:sum(by[m])}))}}
function rgChart(B,pick,site){const cols=B.b.map(x=>({l:x.l,v:pick(x.o),s:site?x.o[1]:0}));
 if(B.u==="day"&&cols.length>14)return spark(cols.map(c=>c.v),B.b.map(x=>dm(x.k[0])));
 return bars(cols,{sm:true})}
// the days on which the counting itself changed: a comparison across them would show the change of counting, not of people
const VIS_FROM="2026-10-19",SHR_FROM="2026-11-22";
// is a move larger than chance: counts of people come in clusters, so twice the plain spread; shares by the 99% rule of the funnels card
const cntBig=(a,b)=>Math.abs(a-b)>4*Math.sqrt(a+b);
function renderRange(C){rgFix();const k=S.f+"|"+S.t,y=yday(),d=RG.key===k?RG.d:null;
 if(!RG.busy&&(d?Date.now()-(RG.at||0)>3600e3:!(RG.key===k&&RG.err)))setTimeout(loadRange,0);
 const pre=rgPre(),again='<button type="button" data-rgr>לנסות שוב</button>',st=S.v==="st"&&S.g&&QS[S.g];
 let h='<div class="d-home rg">'+(st?crumb(QS[S.g].name):"")+strips(C)+'<section class="d-card d-lc"><h3 class="d-h">טווח תאריכים <small>ימים מלאים, עד אתמול</small></h3>'
  +'<div class="rg-pre" role="group" aria-label="תקופות מוכנות">'+pre.map(p=>'<button type="button" data-rgp="'+p[1]+"|"+p[2]+'"'+(p[1]===S.f&&p[2]===S.t?' aria-current="true"':"")+">"+p[0]+"</button>").join("")+"</div>"
  +'<form class="rg-in" data-rg><label>מתאריך<input type="date" name="f" required min="'+SITE_FROM+'" max="'+y+'" value="'+S.f+'"></label><label>עד תאריך<input type="date" name="t" required min="'+SITE_FROM+'" max="'+y+'" value="'+S.t+'"></label><button type="submit">הצג</button></form>'
  +note((st?"בטווח מותאם מוצגים כל המספרים יחד, לא רק «"+esc(QS[S.g].name)+"». ":"")+"הנתונים מתחילים ב-"+dmy(SITE_FROM)+", היום הראשון שבו נספרו בדיקות גם באתר וגם באפליקציה."+(d&&!d.P?"":" כל מספר מושווה לאותו מספר ימים שלפני התקופה."))+"</section>";
 if(!d){h+='<section class="d-card d-lc">'+(RG.key===k&&RG.err?'<p class="rg-err">'+({dates:"התאריכים לא תקינים.",order:"תאריך ההתחלה מאוחר מתאריך הסיום."}[RG.err]||"גוגל אנליטיקס לא ענה הפעם. "+again)+"</p>":'<p class="rg-err">המספרים של '+esc(dmy(S.f))+" עד "+esc(dmy(S.t))+" בדרך מגוגל אנליטיקס…</p>")+"</section></div>";return h}
 const hasP=!!d.P,days=d.days,at=(i,e,p)=>{if(!d.ev)return null;const x=(d.ev[i]||{})[e];return x?(p==null?x[0]+x[1]:x[p]):0},ap=i=>d.app&&d.app[i]||null,chk=i=>at(i,"car_lookup"),
  // visits were first counted on 19.10: an average of their own days, and no comparison with days before it
  vd=Math.max(0,Math.min(days,between(VIS_FROM,d.t)+1)),per=(a,b)=>b&&a!=null?a/b*100:null,dw=days===1?"ביום שלפני":"ב-"+n(days)+" הימים שלפני";
 const ch=(a,b)=>a==null||b==null?"-":a===b?'<span class="flat">כמו קודם</span>':!b?'<span class="flat">קודם 0</span>':cntBig(a,b)?pcd(a,b):'<span class="flat">'+sgb(a-b)+", בטווח הרגיל</span>";
 const cnt=(l,f,sub,dd,noP,brk)=>{const a=f(0),b=hasP&&!noP?f(1):null,D=dd==null?days:dd;return [l+(sub?"<small>"+sub+"</small>":""),n(a),a==null||!D?"-":n1(a/D),b==null?"-":n(b),b==null?"-":brk&&a<b?'<span class="flat">'+sgb(a-b)+", הספירה השתנתה</span>":ch(a,b)]};
 // a share: the people it is counted on decide whether a move is more than chance
 const rate=(l,kf,nf,o)=>{o=o||{};const A=nf(0),B=hasP?nf(1):null,x=per(kf(0),A),z=hasP&&!o.noP?per(kf(1),B):null,fm=o.per?n1:pc,g=z==null||x==null?0:sigD(kf(0),A,kf(1),B),df=z==null||x==null?"-":Math.abs(x-z)<.05?'<span class="flat">כמו קודם</span>':g?'<span class="'+((g>0)!==!!o.low?"up":"down")+'">'+'<bdi dir="ltr">'+(g>0?"▲ ":"▼ ")+n1(Math.abs(x-z))+"</bdi></span>"+(o.per?"":" נקודות"):'<span class="flat">'+(x>z?"+":"−")+n1(Math.abs(x-z))+", בטווח הרגיל</span>";
  return [l+(o.sub?"<small>"+o.sub+"</small>":""),x==null?"-":fm(x),"-",z==null?"-":fm(z),df]};
 const fl=i=>{const o=d.fails&&d.fails[i];if(!o)return null;let f=0,a=0;for(const x in o){a+=o[x];if(x!=="not_found"&&x!=="devoff")f+=o[x]}return [f,a]},du=i=>{const o=d.durs&&d.durs[i];if(!o)return null;const s=(o["5to10"]||0)+(o.gt10||0);return [s,s+(o.lt2||0)+(o["2to5"]||0)]};
 const p0=hasP?d.P[0]:d.f,shX=p0<SHR_FROM&&d.t>=SHR_FROM,visX=hasP&&d.P[0]<VIS_FROM,visB=vbrk(p0,d.t);
 const rows=[cnt("בדיקות רכב",chk,"באפליקציה ובאתר"),cnt("בדיקות באפליקציה",i=>at(i,"car_lookup",0)),cnt("בדיקות באתר",i=>at(i,"car_lookup",1)),cnt("כניסות לאתר",i=>at(i,"web_visit",1),"לעמוד הראשי, פעם אחת לכל כניסה"+(d.f<VIS_FROM?". נספרות מ-"+dm(VIS_FROM):"")+(visB?". מ-"+dm(VBRK)+" בלי פתיחות של מערכות אוטומטיות":""),vd,visX,visB),
  cnt("התקנות חדשות",i=>ap(i)?ap(i).installs:null,"מכשירים בישראל"),cnt("מכשירים פעילים באפליקציה",i=>ap(i)?ap(i).active:null,"בישראל, כל מכשיר פעם אחת בתקופה",0),
  rate("שמירות ל-100 בדיקות",i=>at(i,"car_save"),chk,{per:1}),rate("שיתופים ל-100 בדיקות",i=>at(i,"share"),chk,{per:1,noP:shX,sub:shX?"נספרים אחרת מ-"+dm(SHR_FROM)+", ולכן בלי השוואה":""}),
  rate("בדיקות שנכשלו",i=>fl(i)&&fl(i)[0],i=>fl(i)&&chk(i)!=null?chk(i)+fl(i)[1]:null,{low:1,sub:"בלי מספר שלא נמצא ובלי טלפון בלי רשת"}),rate("בדיקות איטיות",i=>du(i)&&du(i)[0],i=>du(i)&&du(i)[1],{low:1,sub:"יותר מ-5 שניות"})];
 const er=Object.keys(d.errors||{}).length;
 if(er)h+='<section class="d-card d-lc"><p class="rg-err">'+(er===1?"חלק אחד מהנתונים לא הגיע":n(er)+" חלקים מהנתונים לא הגיעו")+" מגוגל, "+(er===1?"ומוצג":"ומוצגים")+" כאן כמקף. "+again+"</p></section>";
 h+='<section class="rg-big">'+[["בדיקות רכב",chk(0),days],["כניסות לאתר",at(0,"web_visit",1),vd],["התקנות חדשות",ap(0)?ap(0).installs:null,days]].map(x=>'<div class="d-card"><span>'+x[0]+"</span><b>"+n(x[1])+"</b><small>"+(x[1]==null||!x[2]?"":n1(x[1]/x[2])+" ביום בממוצע")+"</small></div>").join("")+"</section>";
 h+='<section class="d-card d-lc"><h3 class="d-h">'+(days===1?esc(dmy(d.f)):esc(dmy(d.f))+" עד "+esc(dmy(d.t)))+" <small>"+(days===1?"יום אחד":n(days)+" ימים")+(d.at?", הנתונים מ-"+hm(d.at):"")+"</small></h3>"+(d.at&&d.t===addD(ild(d.at),-1)&&hmAt(d.at)<"12:00"?note("אתמול עוד לא נספר עד הסוף. גוגל מסיים לספור אותו ב-12:00."):"")
  +tbl(hasP?["","בתקופה","ממוצע ליום","לפני כן","שינוי"]:["","בתקופה","ממוצע ליום"],hasP?rows:rows.map(r=>r.slice(0,3)),"rg-t")
  +note(hasP?"«לפני כן»: "+(days===1?"היום שלפני, "+esc(dmy(d.P[0])):n(days)+" הימים שלפני, "+esc(dmy(d.P[0]))+" עד "+esc(dmy(d.P[1])))+". צבע ואחוז מופיעים רק כשהשינוי גדול מתנודה רגילה."+(days%7&&days<28?" התקופה לא מורכבת משבועות שלמים, ולכן ימי השבוע בשתי התקופות שונים; בסוף השבוע יש פחות בדיקות.":""):"אין תקופה קודמת להשוואה: לפני "+esc(dmy(d.from))+" הנתונים לא נספרו במלואם.")+"</section>";
 let gC="",gS="";
 if(d.daily){const B=rgBuckets(d),un=B.u==="day"?"ביום":B.u==="week"?"בשבוע":"בחודש";
  gC+='<div class="d-card d-lc"><h3 class="d-h">בדיקות רכב '+un+(B.u==="day"&&B.b.length>14?"":" <small>החלק העליון: באתר</small>")+"</h3>"+rgChart(B,o=>o[0]+o[1],true)+"</div>"
   +'<div class="d-card d-lc"><h3 class="d-h">כניסות לאתר '+un+(d.f<VIS_FROM?" <small>נספרות מ-"+dm(VIS_FROM)+"</small>":"")+"</h3>"+rgChart(B,o=>o[2])+"</div>"+(d.noInst?"":'<div class="d-card d-lc"><h3 class="d-h">התקנות חדשות '+un+"</h3>"+rgChart(B,o=>o[3])+"</div>")
   +(B.u==="week"&&B.b[0]&&B.b[0].k.length<7?note("* השבוע הראשון חלקי: "+(B.b[0].k.length===1?"יום אחד":B.b[0].k.length+" ימים")+"."):"")}
 if(d.bs){const b0=d.bs[0]||{},b1=d.bs[1]||{},z=[0,0],K=[...new Set(Object.keys(b0).concat(Object.keys(b1)))].filter(x=>(b0[x]||z)[0]||(b0[x]||z)[1]||(b1[x]||z)[1]).sort((a,b)=>(a==="app"?-1:b==="app"?1:0)||((b0[b]||z)[1]-(b0[a]||z)[1])||((b1[b]||z)[1]-(b1[a]||z)[1]));
  gS='<div class="d-card d-lc"><h3 class="d-h">מאיפה הגיעו <small>כניסות ובדיקות לפי מקור</small></h3>'+tbl(["","כניסות לאתר","בדיקות"].concat(hasP?["לפני כן"]:[]),K.map(x=>[esc(SL[x]||x),x==="app"?"-":n((b0[x]||z)[0]),n((b0[x]||z)[1])].concat(hasP?[n((b1[x]||z)[1])]:[])))+"</div>"}
 return h+(gC&&gS?'<section class="d-dr"><div class="d-col">'+gC+'</div><div class="d-col">'+gS+"</div></section>":gC||gS?'<section class="d-col">'+gC+gS+"</section>":"")+"</div>"}
document.addEventListener("click",e=>{const t=e.target;
 const p=t.closest&&t.closest("[data-rgp]");if(p){e.preventDefault();const x=p.getAttribute("data-rgp").split("|");S.f=x[0];S.t=x[1];sync();render();return}
 if(t.closest&&t.closest("[data-rgr]")){e.preventDefault();RG.key="";RG.err="";render()}});
document.addEventListener("submit",e=>{const f=e.target;if(!f.matches||!f.matches("form[data-rg]"))return;e.preventDefault();const a=f.elements.f.value,b=f.elements.t.value;if(!okD(a)||!okD(b))return;
 if(document.activeElement)document.activeElement.blur();S.f=a;S.t=b;rgFix();sync();render()});
function readURL(){const q=new URLSearchParams(location.search),v=q.get("v")||"",w=q.get("w")||"",m=q.get("m")||"",g=q.get("g")||"";
 if(NEW){S.g=v==="st"&&own(QS,g)?g:own(G2,v)?G2[v]:null;S.v=S.g?"st":v==="tasks"||v==="live"?v:"home";S.w=w==="today"||w==="m28"||w==="rng"?w:"week";S.f=q.get("f")||"";S.t=q.get("t")||"";if(S.w==="rng")rgFix();S.m=null;if(own(REG,m)&&S.v!=="st"&&stOf(m)){S.v="st";S.g=stOf(m)}return}
 S.v=v==="ceo"||v==="all"||own(DIVS,v)||own(DEPTS,v)?v:"ceo";S.w=own(WIN,w)?w:"week";S.m=own(REG,m)?m:null}
function href(o){const v=o.v||S.v,w=o.w||S.w,m=o.m!==undefined?o.m:S.m,g=NEW&&v==="st"?(o.g!==undefined?o.g:S.g):null;return NEW?"?v="+v+(g?"&g="+g:"")+(w!=="week"?"&w="+w:"")+(w==="rng"&&S.f&&S.t?"&f="+S.f+"&t="+S.t:"")+(m?"&m="+m:""):"?v="+v+"&w="+w+(m?"&m="+m:"")}
function sync(){try{history.replaceState(null,"",location.pathname+href({}))}catch(e){}}
function push(){JUST.clear();try{history.pushState(null,"",location.pathname+href({}))}catch(e){}}   // a new screen: the phone's back button returns to the one before
const rs=w=>{const a=dm(w[0]),b=dm(w[1]),pa=a.split("."),pb=b.split(".");return pa[1]===pb[1]?pa[0]+"–"+b:a+"–"+b};
function renderNav(C){if(NEW){$("btm").hidden=true;$("win").hidden=true;return}
 const dv=DEPTS[S.v]?DEPTS[S.v].div:S.v==="all"?"ceo":S.v,W=C&&C.W;$("win").hidden=false;
 $("btm").innerHTML=[["ceo","מנכ״ל"],["growth","צמיחה"],["product","מוצר"],["business","עסקים"]].map(x=>'<a href="'+href({v:x[0],m:null})+'" data-v="'+x[0]+'"'+(dv===x[0]?' class="on" aria-current="page"':"")+">"+x[1]+"</a>").join("");
 $("win").innerHTML=[["week","שבוע"+(W&&W.W?" "+rs(W.W):"")],["m28","28 ימים"],["today","היום"]].map(x=>'<option value="'+x[0]+'"'+(S.w===x[0]?" selected":"")+">"+x[1]+"</option>").join("")}
let pendScroll=true;
const FOC="a,button,summary,input,select",nth=()=>{const a=document.activeElement,m=$("main");return a&&m.contains(a)?[...m.querySelectorAll(FOC)].indexOf(a):-1};
const ttl=()=>NEW?S.v==="st"&&QS[S.g]?QS[S.g].name:S.v==="tasks"?"מחכה לך":S.v==="live"?"מחוברים עכשיו":"":"";
function render(){const d=window.LVD;if(!d)return;if(NEW&&S.w==="rng"&&document.activeElement&&document.activeElement.closest&&document.activeElement.closest("form[data-rg]"))return;GKN={};const C=ctx(d);window.LVC=C;renderNav(C);$("per").innerHTML=NEW&&S.v!=="tasks"&&S.v!=="live"&&!(S.v==="st"&&S.g==="money")?qseg():"";if(NEW)$("onl").hidden=!window.lastOnl||S.v==="home"||S.v==="live";
 let h;try{h=NEW&&S.w==="rng"&&(S.v==="home"||(S.v==="st"&&S.g!=="money"))?renderRange(C):NEW?(S.v==="st"?renderStation(C,S.g):S.v==="tasks"?renderTasks(C):S.v==="live"?renderLive(C):renderHome(C)):S.v==="ceo"?renderCeo(C):S.v==="all"?renderAll(C):renderDiv(C,DIVS[S.v]?S.v:DEPTS[S.v].div)}catch(e){h='<section class="card"><p>המסך לא הצליח להיבנות: '+esc(e&&e.message||e)+"</p></section>"}
 const L=C.LG,fi=nth(),fn=fi<0?0:$("main").querySelectorAll(FOC).length;document.title=(ttl()?ttl()+" · ":"")+"לוחית"+(ttl()?"":" · מצב העסק");$("main").className=NEW?"narrow qm":S.v==="ceo"||S.v==="all"?"narrow":"";
 $("main").innerHTML=h+'<footer class="foot"><span>גרסה '+esc(d.build||"")+'</span><span>'+(d.at?"הנתונים מ-"+hm(d.at):"")+'</span><span>כל השעות בשעון ישראל.'+(wkS(C)?" השבוע: "+wkS(C)+(between(C.W.W[1],C.td)>1?", ואתמול ייכנס אליו ב-12:00":"")+".":"")+' יעד שבועי יש רק לבדיקות רכב.</span>'+(NEW?'<a href="/live/v2" rel="nofollow">המסך הקודם</a>':'<a href="/live" rel="nofollow">למסך החדש</a>')+'</footer>';
 if(fi>=0){const A=$("main").querySelectorAll(FOC);if(A.length===fn&&A[fi])A[fi].focus({preventScroll:true})}
 if(pendScroll){pendScroll=false;const el=!NEW&&DEPTS[S.v]?$("d-"+S.v):null;if(el)el.scrollIntoView({block:"start"})}
 if(S.m)openDrill(C,S.m)}
async function kept(){try{const r=await fetch("/live/data?kept=1",{cache:"no-store",headers:{"X-Requested-With":"XMLHttpRequest"},signal:AbortSignal.timeout?AbortSignal.timeout(1e4):undefined});if(r.status!==200)return;const d=await r.json();if(window.LVD)return;
 window.LVD=d;render();pulse();const m=$("meta"),a=m.querySelector("[data-again]"),t="הנתונים מ-"+hm(d.at);if(a)a.insertAdjacentText("beforebegin",t+". ");else{m.className="meta old";m.innerHTML='<span class="dot"></span><span>'+t+", מתעדכן עכשיו</span>"}}catch(e){}}
// a page left open over a release still runs the old script: when it comes back into view it loads itself again, at most once an hour (24.12.2026).
// Its own version is written on the html tag when the page is served; an answer kept from before a release says nothing about the version.
const PB=(document.documentElement.dataset||{}).b||"";
function newer(d){if(!PB||!d.build||d.build===PB||d.late||d.stale)return false;try{if(Date.now()-(Number(sessionStorage.getItem("lv-re"))||0)<36e5)return false;sessionStorage.setItem("lv-re",String(Date.now()))}catch(e){return false}location.reload();return true}
async function go(back){const meta=$("meta");try{const r=await fetch("/live/data",{cache:"no-store",headers:{"X-Requested-With":"XMLHttpRequest"},signal:AbortSignal.timeout?AbortSignal.timeout(35e3):undefined});if(!r.ok)throw r.status;const d=await r.json();if(back===true&&newer(d))return;window.LVD=d;render();
 const tm=hm(d.at);onl(d.online,d.stale,d.at);
 meta.setAttribute("aria-live",d.stale||d.late?"polite":"off");meta.className="meta"+(d.stale||d.late?" stale":"");meta.innerHTML='<span class="dot"></span><span>'+(d.late?"הנתונים מ-"+tm+". השרת לא ענה בזמן, ננסה שוב בעוד דקה":d.stale?"הנתונים מ-"+tm+". גוגל הגביל זמנית את מספר הבקשות, ננסה שוב בעוד דקה":'<span class="mw">עודכן </span>'+tm)+"</span>"}
 catch(e){const have=window.LVD?hm(window.LVD.at):"",out=e===401||e===403,why=out?"צריך להיכנס שוב":typeof e==="number"&&e!==504?"השרת לא הצליח להכין את הנתונים":typeof e==="number"||(e&&/^(Timeout|Abort)Error$/.test(e.name))?"השרת לא ענה בזמן":navigator.onLine===false?"אין חיבור לרשת":"אין תשובה מהשרת",B='<button type="button" class="lk" data-again="'+(out||(e&&e.name==="TypeError"&&navigator.onLine!==false)?"load":"go")+'">'+(out?"לכניסה":"לנסות עכשיו")+"</button>";
  meta.setAttribute("aria-live","polite");meta.className="meta stale";meta.innerHTML='<span class="dot"></span><span>'+why+(have?". הנתונים מ-"+have:"")+". "+B+"</span>";if(!window.LVD)$("main").innerHTML='<section class="card"><p>הנתונים לא הגיעו: '+why+". המסך ינסה שוב בעוד דקה. "+B+"</p></section>"}
 pulse()}
// the dot beats only while the count is fresh
const pulse=()=>document.documentElement.classList.toggle("onl-old",!window.onlT||Date.now()-window.onlT>3e5);
document.addEventListener("click",e=>{const b=e.target.closest&&e.target.closest("[data-again]");if(!b)return;e.preventDefault();if(b.getAttribute("data-again")==="load")location.reload();else{b.disabled=true;lastGo=Date.now();go()}});
function onl(o,stale,at){const e=$("onl");if(!o)return;const k=(o.app||0)+(o.web||0);
 if(NEW){window.lastOnl=o;window.onlT=at?Date.parse(at):Date.now();pulse();if(window.LVD)window.LVD.online=o;const tm=at?new Date(at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"}):"";
  e.className="onl lchip";e.href="?v=live";e.setAttribute("data-v","live");e.hidden=S.v==="home"||S.v==="live";e.title=n(o.app)+" באפליקציה, "+n(o.web)+" באתר, ב-5 הדקות האחרונות"+(stale?", נתון אחרון שנשמר":"")+(tm?" · "+tm:"");e.innerHTML='<i class="pulse"></i><span><b>'+n(k)+"</b> מחוברים עכשיו</span>";
  document.querySelectorAll("[data-onl]").forEach(x=>{const f=x.getAttribute("data-onl");x.textContent=n(f==="k"?k:o[f]||0)});
  const sp=document.querySelector("[data-onl-split]");if(sp&&sp.children.length===2){sp.children[0].style.width=(k?(o.app||0)/k*100:0).toFixed(1)+"%";sp.children[1].style.width=(k?(o.web||0)/k*100:0).toFixed(1)+"%"}
  return}
 e.hidden=!(k>0);if(!k)return;const tm=at?new Date(at).toLocaleTimeString("he-IL",{timeZone:"Asia/Jerusalem",hour:"2-digit",minute:"2-digit"}):"";
 e.title=n(o.app)+" באפליקציה, "+n(o.web)+" באתר, ב-5 הדקות האחרונות"+(stale?", נתון אחרון שנשמר":"")+(tm?" · "+tm:"");e.innerHTML='<i class="pd"></i><span><b>'+n(k)+"</b> מחוברים</span>"}
async function now(){try{const r=await fetch("/live/now",{cache:"no-store",headers:{"X-Requested-With":"XMLHttpRequest"},signal:AbortSignal.timeout?AbortSignal.timeout(15e3):undefined});if(!r.ok)return;const j=await r.json();onl(j.online,j.stale,j.at)}catch(e){}}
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
 const b=t.closest("[data-done],[data-undo],[data-act],[data-unact]");if(!b)return;b.disabled=true;const pid=["done","undo","act","unact"].map(k=>b.getAttribute("data-"+k)).find(Boolean);PERR.delete(pid);
 try{if(b.hasAttribute("data-done")||b.hasAttribute("data-undo")){const id=b.getAttribute("data-done")||b.getAttribute("data-undo"),on=b.hasAttribute("data-done");const j=await post("/live/cal",{id,done:on});calLocal[id]=on?(j.done&&j.done[id])||new Date().toISOString():0;if(window.LVD)window.LVD.calDone=j.done||window.LVD.calDone}
  else{const id=b.getAttribute("data-act")||b.getAttribute("data-unact"),on=b.hasAttribute("data-act");const j=await post("/live/act",on?{id,c:b.getAttribute("data-c")}:{id,undo:true});actLocal[id]=on?(j.acts&&j.acts[id])||{c:b.getAttribute("data-c"),at:new Date().toISOString()}:0;if(window.LVD)window.LVD.acts=j.acts||window.LVD.acts}
  JUST.add(pid);render()}
 catch(err){b.disabled=false;PERR.add(pid);const p=b.parentNode,o=p&&p.querySelector(".er");if(o)o.remove();if(p)p.insertAdjacentHTML("beforeend",'<span class="er" role="status">לא נשמר. אפשר ללחוץ שוב</span>')}});
document.addEventListener("toggle",e=>{const d=e.target;if(d&&d.matches&&d.matches("details[data-gk]")){const k=d.getAttribute("data-gk");if(d.open)GOPEN.add(k);else{GOPEN.delete(k);}}},true);
document.addEventListener("keydown",e=>{if(e.key==="Escape"&&!$("panel").hidden)closeDrill()});
document.addEventListener("change",e=>{if(e.target&&e.target.id==="win"){S.w=WIN[e.target.value]?e.target.value:"week";sync();render()}});
let lastGo=Date.now();const tick=()=>{if(document.hidden)return;if(Date.now()-lastGo>=59e3){lastGo=Date.now();go()}else{now();pulse()}};
readURL();if(NEW)kept();go();setInterval(tick,30000);document.addEventListener("visibilitychange",()=>{if(!document.hidden){lastGo=Date.now();go(true)}});
window.addEventListener("popstate",()=>{JUST.clear();readURL();if(!S.m&&!$("panel").hidden)closeDrill();render()});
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
    safe(report(env, { dateRanges: DRS, dimensions: [{ name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: noUndo(withReal(any(["car_lookup", "web_visit", "car_save", "share", "lookup_failed"]))), limit: 100 }), "events"),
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
  // installs as the weekly number counts them: new app devices in Israel (newUsers; APP holds Israel only)
  for (const r of app || []) { const o = (ap[ri(r)] ||= { installs: 0, active: 0 }); o.installs += nv(r); o.active += Number(r.metricValues[1].value); }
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
  // a report that did not come is null, so that the page shows a dash and not a zero
  const d = { f, t, days, P: hasP ? P : null, from: RANGE_FROM, ev: evs ? ev : null, app: app ? ap : null, daily: byDay ? daily : null, noInst: inst ? undefined : 1, bs: bySrc ? bs : null, fails: fails ? fk : null, durs: durs ? du : null, errors, at: new Date().toISOString() };
  if (!Object.keys(errors).length) { rngMem.set(key, { t: Date.now(), d }); if (rngMem.size > 40) rngMem.delete(rngMem.keys().next().value); }
  return json(d);
}
// a write (a mark, an answer) is taken only from this page itself: the sign-in cookie goes along with a request that another site starts, the
// Origin header does not lie about who started it, and a plain form cannot send JSON (ops, 24.12.2026)
const ownPost = (req, url) => {
  const o = req.headers.get("origin");
  return (o ? o === url.origin : req.headers.get("sec-fetch-site") === "same-origin") && /^application\/json\b/i.test(req.headers.get("content-type") || "");
};
export default {
  // every 10 minutes, whether or not anyone has the screen open: keep the realtime tally going (realtime covers only 30 minutes). Until
  // live-31 the tally saw only the minutes /live was open: on 20.10 it held about two thirds of the day's first opens. Just after midnight the run
  // also keeps yesterday's last minutes.
  async scheduled(ev, env, ctx) {
    const now = Date.now(), today = ilDay(now), before = ilDay(now - 30 * 6e4);
    await rtToday(env, today).catch(() => {});
    if (before !== today) await rtToday(env, before).catch(() => {});
    await goalsTick(env, { week: true }).catch(() => {});   // live goals: once a week after Sunday 09:00 Israel, else nothing
    await visitsFrom(env, true).catch(() => {});
    await jobsRun(env).catch(() => {});   // what changes a few times a day: Search Console, Play's reports, the return windows, where people leave
  },
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (!(await verifyAccess(req, env).catch(() => false))) return new Response("forbidden", { status: 403, headers: HEAD });
    if (req.method === "POST" && !ownPost(req, url)) return json({ ok: false }, 403);
    if (url.pathname === "/live/cal" && req.method === "POST") return calMark(req, env);
    if (url.pathname === "/live/act" && req.method === "POST") return actMark(req, env);
    if (url.pathname === "/live/data") return url.searchParams.get("kept") === "1" ? keptData(env) : liveData(env, ctx);
    if (url.pathname === "/live/range") return rangeData(env, url).catch(e => json({ error: String(e.message || e).slice(0, 160) }, 502));
    if (url.pathname === "/live/now") {
      try { return json({ online: await onlineNow(env), at: new Date(onlAt).toISOString() }); }
      catch (e) { if (/ 429/.test(String(e.message))) backoffUntil = Date.now() + 300e3; return onl ? json({ online: onl, at: new Date(onlAt).toISOString(), stale: true }) : json({ error: "unavailable" }, 502); }
    }
    if (url.pathname === "/live/v1" || url.pathname === "/live/v1/") return Response.redirect(url.origin + "/live", 302);   // the screen of before 3.11.2026
    if (url.pathname === "/live" || url.pathname === "/live/" || url.pathname === "/live/v2" || url.pathname === "/live/v2/") return new Response(PAGE2.replace("<html ", '<html data-b="' + BUILD + '" '), { headers: { ...HEAD, "content-type": "text/html; charset=utf-8" } });
    return new Response("not found", { status: 404, headers: HEAD });
  }
};
