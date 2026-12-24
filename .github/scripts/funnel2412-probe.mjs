// One-off (probe-perf branch, not for main), 24.12.2026 for the measurement thread (Dudu 24.12 07:28 UTC: check /live and the funnels end to end).
// Where people drop off, on the site and in the app: device-level funnels, retention by install week, failures by reason, actions by place and source.
// Read-only GA4 reports, asked one after the other (never more than one at a time). Encrypted with .github/seo-data.pub.pem; the log has no numbers.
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
// event tables
await part("fail", () => rep(["platform", cd("kind"), cd("why")], ["lookup_failed"]));
await part("failDay", () => rep(["date", "platform", cd("kind")], ["lookup_failed"], REAL, ["eventCount"], [{ startDate: "2026-10-29", endDate: "2026-12-23" }]));
await part("failSrc", () => rep([cd("src"), cd("kind")], ["lookup_failed", "car_lookup"], WEB));
for (const p of ["dur", "partial", "hedge", "own", "from", "kind", "src", "make"]) await part("lookup_" + p, () => rep(["platform", cd(p)], ["car_lookup"]));
await part("km", () => rep(["platform", cd("res")], ["km_check"]));
await part("save", () => rep(["platform", "eventName", cd("from")], ["car_save", "car_unsave", "first_save", "mine_set"], REAL, ["eventCount", "totalUsers"]));
await part("tabs", () => rep(["platform", cd("tab")], ["tab_view"], REAL, ["eventCount", "totalUsers"]));
for (const p of ["from", "kind", "via", "where"]) await part("share_" + p, () => rep(["platform", "eventName", cd(p)], ["share", "share_open", "link_landing", "link_open"]));
await part("webInst", () => rep(["eventName", cd("where"), cd("src")], ["web_install_click", "web_install_prompt", "web_hint_click"], WEB));
await part("srcEv", () => rep([cd("src"), "eventName"], null, WEB, ["eventCount", "totalUsers"]));
await part("campEv", () => rep([cd("camp"), "eventName"], ["web_visit", "car_lookup", "tab_view", "web_install_click", "car_save", "share"], WEB, ["eventCount", "totalUsers"]));
await part("srcDay", () => rep(["date", cd("src"), "eventName"], ["web_visit", "car_lookup", "web_install_click", "link_landing"], WEB, ["eventCount"], [{ startDate: "2026-10-29", endDate: "2026-12-23" }]));
await part("verEv", () => rep(["appVersion", "eventName"], null, APP, ["eventCount", "totalUsers"]));
await part("verDay", () => rep(["date", "appVersion"], null, APP, ["activeUsers", "newUsers"], [{ startDate: "2026-10-29", endDate: "2026-12-23" }]));
await part("srcNew", () => rep(["firstUserSource", "firstUserMedium"], null, APP, ["newUsers", "activeUsers"]));
await part("exp", () => rep(["platform", cd("exp"), cd("exp_v"), "eventName"], ["exp_expose", "car_save", "share", "web_install_click", "mine_set", "file_cta_shown"], REAL, ["eventCount", "totalUsers"]));
await part("osVer", () => rep(["operatingSystemVersion"], ["first_open"], APP));
await part("dayEv", () => rep(["date", "platform", "eventName"], ["web_visit", "car_lookup", "first_open", "car_save", "share", "share_open", "app_remove", "app_return", "web_install_click", "lookup_failed", "tab_view", "link_landing"], REAL, ["eventCount", "totalUsers"], [{ startDate: "2026-10-15", endDate: "2026-12-23" }]));
// retention by install week (app, Israel): how many of a week's new devices were active on day N
const wk = []; for (let t = Date.parse("2026-10-18T12:00:00Z"); t <= Date.parse("2026-12-16T12:00:00Z"); t += 7 * 864e5) { const a = new Date(t).toISOString().slice(0, 10), b = new Date(t + 6 * 864e5).toISOString().slice(0, 10); if (b <= "2026-12-22") wk.push([a, b]); }
for (const [a, b] of wk) await part("coh_" + a, () => call("v1beta", "runReport", { dimensions: [{ name: "cohort" }, { name: "cohortNthDay" }], metrics: [{ name: "cohortActiveUsers" }, { name: "cohortTotalUsers" }], dimensionFilter: APP,
  cohortSpec: { cohorts: [{ name: a, dimension: "firstSessionDate", dateRange: { startDate: a, endDate: b } }], cohortsRange: { granularity: "DAILY", startOffset: 0, endOffset: 30 } }, limit: 100 }).then(rows));
// device-level funnels (closed: each step after the one before)
const ev = n => ({ funnelEventFilter: { eventName: n } }), orEv = ns => ({ orGroup: { expressions: ns.map(ev) } }), ff = (f, v) => ({ funnelFieldFilter: { fieldName: f, stringFilter: { value: v } } });
const only = (x, plat) => ({ andGroup: { expressions: [x, ff("platform", plat), ...(plat === "Android" ? [ff("countryId", "IL")] : [])] } });
const fun = async (plat, steps, o = {}) => { const body = { dateRanges: [o.range || C], funnel: { isOpenFunnel: false, steps: steps.map((s, i) => ({ name: s[0], isDirectlyFollowedBy: false, filterExpression: only(s[1], plat), ...(i && s[2] ? { withinDurationFromPriorStep: s[2] + "s" } : {}) })) }, ...(o.by ? { funnelBreakdown: { breakdownDimension: { name: o.by }, limit: 15 } } : {}), limit: 1000 };
  const j = await call("v1alpha", "runFunnelReport", body), t = j.funnelTable || {}; return { dims: (t.dimensionHeaders || []).map(x => x.name), mets: (t.metricHeaders || []).map(x => x.name), rows: rows(t) }; };
const VAL = ["car_save", "share", "checklist_pdf", "seller_msg", "buy_step_done", "web_install_click", "history_pdf", "compare_open", "transfer_link"];
const WF = { main: [["visit", ev("web_visit")], ["check", ev("car_lookup")], ["tab", ev("tab_view")], ["value", orEv(VAL)]],
  inst: [["visit", ev("web_visit")], ["check", ev("car_lookup")], ["install_click", ev("web_install_click")]], visInst: [["visit", ev("web_visit")], ["install_click", ev("web_install_click")]],
  fail: [["visit", ev("web_visit")], ["fail", ev("lookup_failed")], ["check_after", ev("car_lookup")]], second: [["visit", ev("web_visit")], ["check", ev("car_lookup")], ["repeat", ev("lookup_repeat")]],
  landing: [["landing", ev("link_landing")], ["check", ev("car_lookup")], ["tab", ev("tab_view")]], save: [["check", ev("car_lookup")], ["save", ev("car_save")]], share: [["check", ev("car_lookup")], ["share_open", ev("share_open")], ["share", ev("share")]] };
for (const k in WF) { await part("w_" + k, () => fun("web", WF[k])); await part("w_" + k + "_prev", () => fun("web", WF[k], { range: P })); }
await part("w_main_src", () => fun("web", WF.main, { by: cd("src") })); await part("w_inst_src", () => fun("web", WF.inst, { by: cd("src") }));
const D = 864e2, AF = { start: [["open", ev("first_open")], ["check", ev("car_lookup")], ["tab", ev("tab_view")], ["value", orEv(["car_save", "share", "checklist_pdf", "seller_msg", "buy_step_done", "history_pdf", "compare_open", "transfer_link"])]],
  fast: [["open", ev("first_open")], ["check", ev("car_lookup"), 600]], day: [["open", ev("first_open")], ["check", ev("car_lookup"), D]], save: [["open", ev("first_open")], ["check", ev("car_lookup"), D], ["save", ev("car_save"), D]],
  back: [["open", ev("first_open")], ["back", ev("app_return"), 8 * D]], saveBack: [["open", ev("first_open")], ["save", ev("car_save"), D], ["back", ev("app_return"), 8 * D]],
  gone1: [["open", ev("first_open")], ["removed", ev("app_remove"), D]], gone7: [["open", ev("first_open")], ["removed", ev("app_remove"), 7 * D]], gone28: [["open", ev("first_open")], ["removed", ev("app_remove")]],
  checkGone: [["open", ev("first_open")], ["check", ev("car_lookup"), D], ["removed", ev("app_remove")]], failFirst: [["open", ev("first_open")], ["fail", ev("lookup_failed"), D]], failGone: [["open", ev("first_open")], ["fail", ev("lookup_failed"), D], ["removed", ev("app_remove")]],
  share: [["check", ev("car_lookup")], ["share_open", ev("share_open")], ["share", ev("share")]], alert: [["sent", ev("notif_sent")], ["open", ev("notif_open")]], camera: [["camera", ev("camera_scan")], ["check", ev("car_lookup"), 600]] };
for (const k in AF) { await part("a_" + k, () => fun("Android", AF[k])); await part("a_" + k + "_prev", () => fun("Android", AF[k], { range: P })); }
for (const k of ["start", "save", "back", "gone7"]) { await part("a_" + k + "_src", () => fun("Android", AF[k], { by: "firstUserSource" })); await part("a_" + k + "_ver", () => fun("Android", AF[k], { by: "appVersion" })); }
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/funnel.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; failed parts:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
// run 2026-12-24 07:55
