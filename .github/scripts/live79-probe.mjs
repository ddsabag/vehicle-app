// One-off (probe-perf branch, not for main), 24.12.2026 for the measurement thread (Dudu 24.12 07:28 UTC: check /live end to end).
// The Worker of the branch meas/live-e2e-2412 run here with the real sources, six connections at a time as on Cloudflare: its own ten-minute run three
// times, then the page's answer, the kept copy, the ranges; next to them tables straight from GA4 and Cloudflare, so every number can be worked out in a
// second way. Also what each custom dimension holds and who the visits without a known system are. It writes nothing anywhere: KV is read through
// Cloudflare's API and writes stay in this process. Nothing asks luchit.app. Encrypted with .github/seo-data.pub.pem; the log has no numbers of the business.
import crypto from "node:crypto";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
const E = process.env, B = E.B_DIR;   // B: the branch, checked out beside this one
const REAL_FETCH = globalThis.fetch, LIM = 6; let on = 0; const wait = []; let calls = [];
const what = (u, o) => { u = String(u); let b = ""; try { b = typeof o?.body === "string" ? JSON.parse(o.body) : ""; } catch {} return u.replace(/^https:\/\//, "").replace(/\?.*$/, "").slice(0, 90) + (b && b.dimensions ? " " + b.dimensions.map(d => d.name || d).join("+") : ""); };
globalThis.fetch = async (u, o) => {
  if (on >= LIM) await new Promise(r => wait.push(r)); else on++;
  const t = Date.now(), c = [what(u, o), 0, 0]; calls.push(c);
  try { const r = await REAL_FETCH(u, o), body = [204, 304].includes(r.status) ? null : await r.arrayBuffer(); c[1] = r.status; c[2] = Date.now() - t; return new Response(body, { status: r.status, headers: r.headers }); }
  catch (e) { c[1] = String(e.name || e); c[2] = Date.now() - t; throw e; }
  finally { const n = wait.shift(); if (n) n(); else on--; }
};
const WJS = fs.readFileSync(B + "/worker/live/worker.js", "utf8"), toml = fs.readFileSync(B + "/worker/live/wrangler.toml", "utf8");
const tmp = E.RUNNER_TEMP + "/live79-worker.mjs";
fs.writeFileSync(tmp, WJS.replace("export default", "const _default =") + "\nexport { liveData, keptData, jobsRun, rangeData, onlineNow, realtime, report, funnel, cfQuery, ilDay, addDays, REAL, APP, noUndo, googleToken, SC, CUT, BUILD };\n");
const tv = (k, dflt) => (new RegExp("^" + k + '\\s*=\\s*"([^"]+)"', "m").exec(toml) || [0, dflt])[1];
const rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
const cf = p => REAL_FETCH("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
let ns = null; const own = new Map();   // own: what this run "wrote"
const nsId = async () => ns ??= ((await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || []).find(x => x.title === "luchit-alerts")?.id || "";
const ALERTS = {
  get: async (k, type) => { if (own.has(k)) return type === "json" ? JSON.parse(own.get(k)) : own.get(k); const id = await nsId(); if (!id) return null; const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); if (r.status === 404) return null; if (!r.ok) throw new Error("kv " + r.status); return type === "json" ? r.json() : r.text(); },
  put: async (k, v) => { own.set(k, String(v)); }, list: async () => ({ keys: [] }),
};
const kept = new Map(), keyOf = k => String(k.url || k);
globalThis.caches = { default: { match: async k => { const v = kept.get(keyOf(k)); return v ? new Response(v) : undefined; }, put: async (k, r) => { kept.set(keyOf(k), await r.text()); } } };
const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", "557990379"), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", "pubsite_prod_4688106336294834537"), GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
const W = await import(tmp), ctx = { waitUntil() {} };
const out = { generated: new Date().toISOString(), build: String(W.BUILD || ""), parts: {}, ms: {}, calls: {} };
const part = async (name, fn) => { const t = Date.now(); calls = []; try { out.parts[name] = await fn(); out.ms[name] = Date.now() - t; console.log(name, "ok", out.ms[name], "ms, calls", calls.length); }
  catch (e) { out.parts[name] = { error: String(e.message || e).slice(0, 500) }; out.ms[name] = Date.now() - t; console.log(name, "failed", String(e.message || e).replace(/\d/g, "#").slice(0, 200)); } out.calls[name] = calls; };
const P = out.parts;
// ---- the Worker itself ----
for (const i of [1, 2, 3]) await part("run" + i, async () => { await W.jobsRun(env); return [...own.keys()]; });
await part("jobs", async () => JSON.parse(own.get("lv:jobs") || "null"));
await part("snap", async () => (await W.liveData(env, ctx)).json());
await part("snapAgain", async () => { const d = await (await W.liveData(env, ctx)).json(); return { at: d.at, errors: d.errors }; });
await part("kept", async () => { const r = await W.keptData(env); return r.status === 200 ? r.json() : r.status; });
await part("online", () => W.onlineNow(env));
const td = W.ilDay(Date.now()), y = W.addDays(td, -1), rng = async (f, t) => (await W.rangeData(env, new URL("https://x/live/range?f=" + f + "&t=" + t))).json();
await part("rAll", () => rng("2026-10-15", y)); await part("r30", () => rng(W.addDays(td, -30), y)); await part("r7", () => rng(W.addDays(td, -7), y)); await part("rNov", () => rng("2026-11-01", "2026-11-30"));
out.cut = [...(W.CUT || [])];
console.log("page errors:", Object.keys(P.snap?.errors || {}).join(", ") || "none", "| cut reports:", out.cut.join(", ") || "none", "| kept copy same as the page:", (() => { const a = { ...(P.snap || {}) }, b = { ...(P.kept || {}) }; for (const k of ["kept", "online", "mins", "events", "calDone", "acts"]) { delete a[k]; delete b[k]; } return JSON.stringify(a) === JSON.stringify(b); })());
// ---- tables straight from the sources ----
const rows = r => r.map(x => [...(x.dimensionValues || []).map(v => v.value), ...(x.metricValues || []).map(v => +v.value)]);
const eq = (f, v) => ({ filter: { fieldName: f, stringFilter: { value: v } } }), any = (f, values) => ({ filter: { fieldName: f, inListFilter: { values } } }), and = (...x) => ({ andGroup: { expressions: x } }), dim = (...n) => n.map(name => ({ name })), met = dim, cd = p => "customEvent:" + p;
const ga = (r, d, m, f, limit = 100000) => W.report(env, { dateRanges: [{ startDate: r[0], endDate: r[1] }], dimensions: dim(...d), metrics: met(...m), ...(f ? { dimensionFilter: f } : {}), limit }).then(rows);
const R60 = ["60daysAgo", "today"], R28 = ["28daysAgo", "yesterday"], WEB = eq("platform", "web");
await part("tEv", () => ga(R60, ["date", "platform", "countryId", "eventName"], ["eventCount", "totalUsers"]));
await part("tNew", () => ga(R60, ["date", "platform", "countryId", "appVersion"], ["newUsers", "activeUsers"]));
await part("tKind", () => ga(R28, ["date", "platform", "eventName", cd("kind")], ["eventCount"], and(W.REAL, any("eventName", ["lookup_failed", "car_lookup", "km_check", "share", "car_save", "search_no_result"]))));
await part("tHour", () => ga(["yesterday", "today"], ["date", "hour", "eventName"], ["eventCount"], and(W.REAL, any("eventName", ["car_lookup", "first_open", "web_visit", "share"]))));
await part("tSrc", () => ga(["2026-10-15", "today"], ["date", cd("src"), "eventName"], ["eventCount"], and(WEB, any("eventName", ["web_visit", "car_lookup", "link_landing", "web_install_click"]))));
await part("tFrom", () => ga(R60, ["date", "platform", cd("from")], ["eventCount"], and(W.REAL, eq("eventName", "car_save"))));
// a count with and without the rule «ביטול is not a save»: only car_save may differ
await part("noUndo", async () => { const q = f => ga(["14daysAgo", "yesterday"], ["eventName"], ["eventCount", "totalUsers"], f), [a, b] = await Promise.all([q(W.REAL), q(W.noUndo(W.REAL))]), m = new Map(b.map(x => [x[0], x])), diff = a.filter(x => JSON.stringify(m.get(x[0])) !== JSON.stringify(x)).map(x => [x, m.get(x[0]) || null]);
  console.log("events whose count changes with the undo rule:", diff.map(x => x[0][0]).join(", ") || "none", "of", a.length); return { events: a.length, diff }; });
// funnels: the country filter is taken, and two date ranges in one call
const fe = n => ({ funnelEventFilter: { eventName: n } }), ff = (f, v, matchType) => ({ funnelFieldFilter: { fieldName: f, stringFilter: { value: v, ...(matchType ? { matchType } : {}) } } }), fall = (...x) => ({ andGroup: { expressions: x } });
const step = (name, f, d) => ({ name, filterExpression: f, ...(d ? { withinDurationFromPriorStep: d * 86400 + "s", isDirectlyFollowedBy: false } : name === "first" ? {} : { isDirectlyFollowedBy: false }) });
await part("fCountry", async () => { const q = il => W.funnel(env, { dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }], funnel: { isOpenFunnel: false, steps: [step("first", fall(fe("first_open"), ff("platform", "Android"), ...(il ? [ff("countryId", "IL")] : []))), step("check", fe("car_lookup"), 1)] } }).then(rows); return { il: await q(true), all: await q(false) }; });
await part("fTwoRanges", () => W.funnel(env, { dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }, { startDate: "56daysAgo", endDate: "29daysAgo" }], funnel: { isOpenFunnel: false, steps: [step("first", fall(fe("first_open"), ff("platform", "Android"), ff("countryId", "IL"))), step("check", fe("car_lookup"), 1)] } }).then(rows));
// for marketing: of the installs from a group post, from Play's own search and with no source, how many checked a car again in a later session
{ const IL = [ff("platform", "Android"), ff("countryId", "IL")], G = { posts: [ff("firstUserCampaignName", "fbg_", "BEGINS_WITH")], groups: [ff("firstUserSource", "facebook")], play: [ff("firstUserSource", "google-play")], direct: [ff("firstUserSource", "(direct)")], whatsapp: [ff("firstUserSource", "whatsapp")] };
  for (const [k, f] of Object.entries(G)) for (const d of [7, 14]) await part("mRet_" + k + "_" + d, () => W.funnel(env, { dateRanges: [{ startDate: "2026-10-20", endDate: "yesterday" }], funnel: { isOpenFunnel: false, steps: [step("first", fall(fe("first_open"), ...IL, ...f)), step("check", fe("car_lookup"), 1), step("later", fe("session_start"), d), step("again", fe("car_lookup"), 1)] }, funnelBreakdown: { breakdownDimension: { name: "isoYearIsoWeek" }, limit: 15 } }).then(rows)); }
await part("mLater", () => ga(["2026-10-20", "yesterday"], ["firstUserSource", "firstUserCampaignName", "newVsReturning"], ["totalUsers", "eventCount"], and(W.APP, eq("eventName", "car_lookup"))));
await part("mBrand", () => ga(["2026-10-20", "yesterday"], ["firstUserSource", "mobileDeviceBranding", "operatingSystemVersion"], ["newUsers"], W.APP));
await part("mCity", () => ga(R28, ["firstUserSource", "mobileDeviceBranding", "mobileDeviceModel", "city"], ["newUsers"], and(W.APP, eq("firstUserSource", "(direct)"))));
// Cloudflare: who are the visits with no known system
const rum = (d, dims, last, lim = 200) => W.cfQuery(env, d, dims, lim, last).then(g => g && g.map(x => [...dims.split(" ").map(k => x.dimensions[k]), Math.round(x.sum.visits), x.count]));
for (const [k, d] of [["Country", "countryName"], ["Browser", "userAgentBrowser"], ["Os", "userAgentOS"], ["Mix", "userAgentOS userAgentBrowser countryName deviceType"], ["Ref", "userAgentOS refererHost"], ["Path", "userAgentOS requestPath"]]) await part("cf" + k, () => rum(W.addDays(td, -14), d, y));
await part("cfUnknownDay", () => rum(W.addDays(td, -28), "date userAgentOS", y, 400));
// ---- what each custom dimension holds: who fills it, how often, and nothing that looks like a plate ----
const admin = async (v, p) => { const r = await fetch("https://analyticsadmin.googleapis.com/" + v + "/properties/557990379" + p, { headers: { authorization: "Bearer " + await W.googleToken(env) }, signal: AbortSignal.timeout(20e3) }); const t = await r.text(); if (!r.ok) throw new Error(r.status + " " + t.replace(/\s+/g, " ").slice(0, 200)); return JSON.parse(t); };
await part("aRetention", () => admin("v1beta", "/dataRetentionSettings")); await part("aProperty", () => admin("v1beta", "")); await part("aDims", () => admin("v1beta", "/customDimensions?pageSize=200")); await part("aMetrics", () => admin("v1beta", "/customMetrics?pageSize=200"));
await part("aStreams", () => admin("v1beta", "/dataStreams")); await part("aKeyEvents", () => admin("v1beta", "/keyEvents?pageSize=200")); await part("aSignals", () => admin("v1alpha", "/googleSignalsSettings")); await part("aAds", () => admin("v1beta", "/googleAdsLinks")); await part("aBq", () => admin("v1alpha", "/bigQueryLinks")); await part("aFirebase", () => admin("v1beta", "/firebaseLinks"));
for (const s of P.aStreams?.dataStreams || []) if (s.type === "WEB_DATA_STREAM") { const id = s.name.split("/").pop(); await part("aEnh_" + id, () => admin("v1alpha", "/dataStreams/" + id + "/enhancedMeasurementSettings")); await part("aRed_" + id, () => admin("v1alpha", "/dataStreams/" + id + "/dataRedactionSettings")); }
const names = (P.aDims?.customDimensions || []).filter(d => d.scope === "EVENT").map(d => d.parameterName), PLATE = /(^|\D)\d{7,8}(\D|$)|\d{2,3}-\d{2,3}-\d{2,3}/;
const DV = out.parts.dims = {}; let seen = [];
await part("dimsRead", async () => { for (let i = 0; i < names.length; i += 6) await Promise.all(names.slice(i, i + 6).map(async n => { try {
    const r = await ga(["2026-10-15", "yesterday"], [cd(n), "eventName"], ["eventCount"], { notExpression: eq(cd(n), "(not set)") }, 5000), ev = {}, vals = {}; for (const [v, e, c] of r) { ev[e] = (ev[e] || 0) + c; vals[v] = (vals[v] || 0) + c; }
    const pl = Object.keys(vals).filter(v => PLATE.test(v)); if (pl.length) seen.push(n); DV[n] = { ev, n: Object.keys(vals).length, top: Object.entries(vals).sort((a, b) => b[1] - a[1]).slice(0, 25), plateLike: pl.slice(0, 20) };
  } catch (e) { DV[n] = { error: String(e.message || e).slice(0, 200) }; } })); return names.length; });
await part("term", () => ga(["2026-10-15", "today"], ["date", "platform", "eventName", cd("term")], ["eventCount"], { notExpression: eq(cd("term"), "(not set)") }, 5000));
// the same question of every place where GA4 keeps an address, a title or a name
for (const n of ["pageLocation", "pagePathPlusQueryString", "landingPagePlusQueryString", "pageReferrer", "pageTitle", "unifiedScreenName", "linkUrl", "searchTerm", "contentId", "fileName"]) await part("addr_" + n, async () => { const r = await ga(["2026-10-15", "yesterday"], [n], ["eventCount"], null, 20000), pl = r.filter(x => PLATE.test(x[0])); if (pl.length) seen.push(n); return { n: r.length, top: r.sort((a, b) => b[1] - a[1]).slice(0, 25), plateLike: pl.slice(0, 40) }; });
out.plateSeen = [...new Set(seen)]; console.log("the plate check is done (what it found is in the encrypted file)");
// ---- the release guard on past days, as it is on main and as the branch has it ----
await part("guard", async () => { const o = {}; for (const day of (E.GUARD_DAYS || "").split(",").filter(Boolean)) for (const [k, dir] of [["main", E.M_DIR], ["branch", B]]) {
    const r = spawnSync("node", [".github/scripts/release-guard.mjs"], { cwd: dir, encoding: "utf8", timeout: 120e3, env: { PATH: E.PATH, HOME: E.HOME, NODE_EXTRA_CA_CERTS: E.NODE_EXTRA_CA_CERTS || "", MODE: "dry", DAY: day, GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON } });
    o[day + " " + k] = (String(r.stdout || "") + String(r.stderr || "")).slice(0, 3000); console.log("guard", day, k, r.status, (/release guard \S+: .*/.exec(r.stdout || "") || [""])[0].slice(0, 200)); } return o; });
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/live79.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; parts with errors:", Object.keys(P).filter(k => P[k] && P[k].error).join(", ") || "none");
// run 1: 24.12.2026 evening
