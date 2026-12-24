// One-off (probe-perf branch, not for main), 24.12.2026 for the measurement thread (the check of /live and the funnels, Dudu 24.12 07:28 UTC).
// Who installs and never checks a car, and whether more people remove the app than before. Read-only GA4 reports, one after the other.
// Encrypted with .github/seo-data.pub.pem; the log has no numbers.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, SA = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON), PROP = "557990379";
const b64 = x => Buffer.from(x).toString("base64url");
const tok = async () => { const n = Math.floor(Date.now() / 1000), h = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })), c = b64(JSON.stringify({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: n, exp: n + 3600 }));
  const s = crypto.createSign("RSA-SHA256").update(h + "." + c).sign(SA.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: h + "." + c + "." + s }) }); return (await r.json()).access_token; };
const T = await tok(), sleep = ms => new Promise(r => setTimeout(r, ms));
const call = async (ver, method, body) => { for (let i = 0; ; i++) { const r = await fetch(`https://analyticsdata.googleapis.com/${ver}/properties/${PROP}:${method}`, { method: "POST", headers: { authorization: "Bearer " + T, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(60e3) });
  if (r.ok) return r.json(); const t = (await r.text()).replace(/\s+/g, " ").slice(0, 300); if (r.status === 429 && i < 4) { await sleep(15e3); continue; } throw new Error(r.status + " " + t); } };
const out = { generated: new Date().toISOString(), cur: ["2026-11-26", "2026-12-23"], prev: ["2026-10-29", "2026-11-25"], parts: {} };
const part = async (k, fn) => { try { out.parts[k] = await fn(); console.log(k, "ok", Array.isArray(out.parts[k]) ? "rows" : ""); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; console.log(k, "failed", String(e.message || e).replace(/\d{3,}/g, "#").slice(0, 160)); } };
const C = { startDate: out.cur[0], endDate: out.cur[1] }, P = { startDate: out.prev[0], endDate: out.prev[1] };
const fld = (f, v) => ({ filter: { fieldName: f, stringFilter: { value: v } } }), any = vs => ({ filter: { fieldName: "eventName", inListFilter: { values: vs } } });
const WEB = fld("platform", "web"), IL = fld("countryId", "IL"), REAL = { orGroup: { expressions: [WEB, IL] } }, APP = { andGroup: { expressions: [fld("platform", "Android"), IL] } };
const and = (...x) => ({ andGroup: { expressions: x } });
const rows = j => (j.rows || []).map(x => [...(x.dimensionValues || []).map(v => v.value), ...(x.metricValues || []).map(v => +v.value)]);
const rep = (dims, evs, filt = REAL, mets = ["eventCount"], ranges = [C, P], limit = 100000) => call("v1beta", "runReport", { dateRanges: ranges, dimensions: dims.map(n => ({ name: n })), metrics: mets.map(n => ({ name: n })), dimensionFilter: evs ? and(filt, any(evs)) : filt, limit }).then(rows);
const cd = p => "customEvent:" + p;
const ev = n => ({ funnelEventFilter: { eventName: n } }), orEv = ns => ({ orGroup: { expressions: ns.map(ev) } }), ff = (f, v) => ({ funnelFieldFilter: { fieldName: f, stringFilter: { value: v } } });
const only = (x, plat) => ({ andGroup: { expressions: [x, ff("platform", plat), ...(plat === "Android" ? [ff("countryId", "IL")] : [])] } });
const fun = async (plat, steps, o = {}) => { const body = { dateRanges: [o.range || C], funnel: { isOpenFunnel: false, steps: steps.map((s, i) => ({ name: s[0], isDirectlyFollowedBy: false, filterExpression: only(s[1], plat), ...(i && s[2] ? { withinDurationFromPriorStep: s[2] + "s" } : {}) })) }, ...(o.by ? { funnelBreakdown: { breakdownDimension: { name: o.by }, limit: 15 } } : {}), limit: 1000 };
  const j = await call("v1alpha", "runFunnelReport", body), t = j.funnelTable || {}; return { dims: (t.dimensionHeaders || []).map(x => x.name), mets: (t.metricHeaders || []).map(x => x.name), rows: rows(t) }; };
// 1. removals within a day and within 7 days, by the week of the install (whole ISO weeks since the launch)
const ALL = { startDate: "2026-10-19", endDate: "2026-12-23" }, D = 864e2, OPEN = ["open", ev("first_open")], CHK = ["check", ev("car_lookup"), D];
await part("gone7wk", () => fun("Android", [OPEN, ["removed", ev("app_remove"), 7 * D]], { range: ALL, by: "isoYearIsoWeek" }));
await part("gone1wk", () => fun("Android", [OPEN, ["removed", ev("app_remove"), D]], { range: ALL, by: "isoYearIsoWeek" }));
await part("chkwk", () => fun("Android", [OPEN, CHK], { range: ALL, by: "isoYearIsoWeek" }));
await part("backwk", () => fun("Android", [OPEN, ["back", ev("app_return"), 8 * D]], { range: ALL, by: "isoYearIsoWeek" }));
await part("gone7wkSrc", () => fun("Android", [OPEN, ["removed", ev("app_remove"), 7 * D]], { range: { startDate: "2026-10-19", endDate: "2026-11-15" }, by: "firstUserSource" }));
// 2. new phones of an unknown source against the rest: do they check a car on day one, by make, system, version, day
const src = (x, dir) => ({ andGroup: { expressions: [x, dir ? ff("firstUserSource", "(direct)") : { notExpression: ff("firstUserSource", "(direct)") }] } });
for (const dir of [true, false]) for (const by of ["mobileDeviceBranding", "operatingSystemVersion", "appVersion", "date", "mobileDeviceModel"])
  await part((dir ? "dir_" : "rest_") + by, () => fun("Android", [["open", src(ev("first_open"), dir)], CHK], { by }));
// 3. what a new phone does at all, and for how long, by source
await part("newEv", () => rep(["firstUserSource", "eventName"], null, and(APP, fld("newVsReturning", "new")), ["totalUsers", "eventCount"], [C]));
await part("eng", () => rep(["firstUserSource", "newVsReturning"], null, APP, ["activeUsers", "sessions", "engagedSessions", "userEngagementDuration"], [C]));
await part("engNew", () => rep(["firstUserSource"], ["first_open", "session_start", "screen_view", "user_engagement"], APP, ["totalUsers", "eventCount"], [C]));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/who.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; failed parts:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
