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
// second read (24.12.2026, 19:50 UTC): does a funnel broken by week put a step in the week of the install or in the week of its own date, and what are the
// exact numbers of the install weeks: a total to the end of the window less the installs that came after them, both read as plain date ranges
const D = 864e2, OPEN = ["open", ev("first_open")], GONE = ["removed", ev("app_remove"), 7 * D];
const raw = async body => { const j = await call("v1alpha", "runFunnelReport", body), t = j.funnelTable || {}; return { dims: (t.dimensionHeaders || []).map(x => x.name), mets: (t.metricHeaders || []).map(x => x.name), rows: rows(t) }; };
const steps = list => list.map((s, i) => ({ name: s[0], isDirectlyFollowedBy: false, filterExpression: only(s[1], "Android"), ...(i && s[2] ? { withinDurationFromPriorStep: s[2] + "s" } : {}) }));
const R = (a, b) => ({ startDate: a, endDate: b }), four = [R("2026-11-16", "2026-12-20"), R("2026-12-14", "2026-12-20"), R("2026-10-19", "2026-11-22"), R("2026-11-16", "2026-11-22")];
await part("gone4", () => raw({ dateRanges: four, funnel: { isOpenFunnel: false, steps: steps([OPEN, GONE]) }, limit: 1000 }));
for (const [i, r] of four.entries()) await part("gone_" + i, () => raw({ dateRanges: [r], funnel: { isOpenFunnel: false, steps: steps([OPEN, GONE]) }, limit: 1000 }));
await part("goneWk", () => raw({ dateRanges: [R("2026-10-19", "2026-12-23")], funnel: { isOpenFunnel: false, steps: steps([OPEN, GONE]) }, funnelBreakdown: { breakdownDimension: { name: "isoYearIsoWeek" }, limit: 15 }, limit: 1000 }));
await part("goneDay", () => raw({ dateRanges: [R("2026-12-07", "2026-12-20")], funnel: { isOpenFunnel: false, steps: steps([OPEN, GONE]) }, funnelBreakdown: { breakdownDimension: { name: "date" }, limit: 15 }, limit: 1000 }));
await part("goneFsd", () => raw({ dateRanges: [R("2026-12-07", "2026-12-20")], funnel: { isOpenFunnel: false, steps: steps([OPEN, GONE]) }, funnelBreakdown: { breakdownDimension: { name: "firstSessionDate" }, limit: 15 }, limit: 1000 }));
// the return windows of /live (savers against the devices that never saved), as the Worker asks them today and as exact install weeks
const fapp = [ff("platform", "Android"), ff("countryId", "IL")];
const rs = (first, d) => [{ name: "start", filterExpression: { andGroup: { expressions: [ev(first), ...fapp] } } }, { name: "back", isDirectlyFollowedBy: false, withinDurationFromPriorStep: d * 864e2 + "s", filterExpression: ev("session_start") }];
const se = n => ({ segmentEventFilter: { eventName: n } }), SC = x => ({ andConditionGroups: [{ conditionScoping: "USER_CRITERIA_ACROSS_ALL_SESSIONS", segmentFilterExpression: se(x) }] });
const never = { name: "never_saved", userSegment: { userInclusionCriteria: SC("first_open"), exclusion: { userExclusionDuration: "USER_EXCLUSION_PERMANENT", userExclusionCriteria: SC("car_save") } } };
for (const [d, tot, late] of [[7, R("2026-10-21", "2026-12-20"), R("2026-12-14", "2026-12-20")], [30, R("2026-10-21", "2026-12-22"), R("2026-11-23", "2026-12-22")]])
  for (const [k, first, seg] of [["s", "first_save", {}], ["ns", "car_lookup", { segments: [never] }]]) {
    await part(`rw${d}_${k}_wk`, () => raw({ dateRanges: [R("2026-10-21", "2026-12-23")], funnel: { isOpenFunnel: false, steps: rs(first, d) }, ...seg, funnelBreakdown: { breakdownDimension: { name: "isoYearIsoWeek" }, limit: 15 }, limit: 1000 }));
    await part(`rw${d}_${k}_two`, () => raw({ dateRanges: [tot, late], funnel: { isOpenFunnel: false, steps: rs(first, d) }, ...seg, limit: 1000 }));
    await part(`rw${d}_${k}_tot`, () => raw({ dateRanges: [tot], funnel: { isOpenFunnel: false, steps: rs(first, d) }, ...seg, limit: 1000 }));
    await part(`rw${d}_${k}_late`, () => raw({ dateRanges: [late], funnel: { isOpenFunnel: false, steps: rs(first, d) }, ...seg, limit: 1000 }));
  }
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/who.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; failed parts:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
