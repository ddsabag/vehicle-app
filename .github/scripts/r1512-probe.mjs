// The 15.12 read of app 1.40.0 (measurement thread, probe-perf branch only, never main), as pre-registered in
// reports/audit-2026-12-05/measurement-w3-prereg.md section 1: before 23.11-30.11, after 2.12-14.12, app by version, site as context.
// The Worker's code is taken from main only for its GA4 reader. Read-only; the output is encrypted with .github/seo-data.pub.pem;
// the log says only which part answered. A run: a new last line in .github/r1512-run.txt.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env;
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const NAMES = ["report", "REAL", "APP", "actsGet", "cfQuery", "ilDay", "addDays", "goalRows", "goalSide", "goalsGet", "gTick", "gView", "collect", "withReal", "googleToken"];
const have = NAMES.filter(n => new RegExp("(?:const|let|function)\\s+" + n + "\\b").test(WJS));
const src = WJS.replace("export default", "const _default =") + "\nexport { " + have.join(", ") + " };\n";
const tmp = E.W_TMP || "/tmp/r1512-worker.mjs";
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
const B = { startDate: "2026-11-23", endDate: "2026-11-30" }, A = { startDate: "2026-12-02", endDate: "2026-12-14" };
const WIN = { B, A }, WEB = eq("platform", "web"), V = { name: "appVersion" }, D = n => ({ name: n }), C = n => ({ name: "customEvent:" + n });
const ev = vs => inList("eventName", vs);
let cust = [];
await part("meta", async () => { const t = await W.googleToken(env); const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${env.GA_PROPERTY_ID}/metadata`, { headers: { authorization: "Bearer " + t } });
  if (!r.ok) throw new Error("metadata " + r.status); const j = await r.json(); cust = (j.dimensions || []).map(d => d.apiName).filter(n => n.startsWith("customEvent:")).map(n => n.slice(12)); return cust; });
const has = n => cust.includes(n), pick = ns => ns.filter(has).map(C);
const both = async (dims, filter, limit = 10000) => { const o = {}; for (const [k, w] of Object.entries(WIN)) o[k] = rows(await W.report(env, { dateRanges: [w], dimensions: dims, metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: filter, limit })); return o; };
const APPF = x => and(W.APP, x);
await part("evVer", () => both([V, D("eventName")], W.APP));
await part("usersVer", async () => { const o = {}; for (const [k, w] of Object.entries(WIN)) o[k] = rows(await W.report(env, { dateRanges: [w], dimensions: [V], metrics: [{ name: "activeUsers" }, { name: "newUsers" }], dimensionFilter: W.APP, limit: 200 })); return o; });
await part("save", () => both([V, D("eventName"), ...pick(["from", "src", "where", "via"])], APPF(ev(["car_save", "car_unsave", "first_save"]))));
await part("alertAsk", () => both([V, D("eventName"), ...pick(["from", "res", "kind", "src", "where"])], APPF(ev(["alert_ask", "alerts_toggle", "alert_kind"]))));
await part("door", () => both([V, D("eventName"), ...pick(["variant", "v", "arm", "exp", "place", "role", "src", "from"]).slice(0, 6)], APPF(ev(["exp_expose", "mine_set", "mine_unset", "file_cta_shown"]))));
await part("doorV", () => both([V, D("eventName"), C("exp"), C("exp_v"), C("src")], APPF(ev(["exp_expose", "mine_set", "mine_unset"]))));
await part("doorUsers", async () => { const o = {}; for (const [k, w] of Object.entries(WIN)) o[k] = rows(await W.report(env, { dateRanges: [w], dimensions: [C("exp_v")], metrics: [{ name: "totalUsers" }], dimensionFilter: APPF(and(eq("eventName", "exp_expose"), eq("customEvent:exp", "file_door"))), limit: 50 })); return o; });
await part("fail", () => both([V, C("kind"), C("why")], APPF(ev(["lookup_failed"]))));
await part("dur", () => both([V, C("dur"), ...pick(["partial"])], APPF(ev(["car_lookup"]))));
await part("lookupDims", () => both([V, ...pick(["partial", "kind", "role", "src"]).slice(0, 4)], APPF(ev(["car_lookup", "lookup_auto_retry", "lookup_slow"]))));
await part("notifDay", () => W.report(env, { dateRanges: [{ startDate: "2026-11-01", endDate: "2026-12-14" }], dimensions: [D("date"), V, D("eventName"), C("kind")], metrics: [{ name: "eventCount" }], dimensionFilter: APPF(ev(["notif_sent", "notif_open"])), limit: 5000 }).then(rows));
await part("cohort", () => W.report(env, { dateRanges: [{ startDate: "2026-11-22", endDate: "2026-12-14" }], dimensions: [D("date"), D("eventName"), V, C("n"), C("kind")], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: APPF(ev(["first_open", "first_save", "app_return"])), limit: 10000 }).then(rows));
await part("crash", () => both([V, ...pick(["kind", "why"]).slice(0, 2)], APPF(ev(["app_exception"]))));
await part("web", () => both([D("eventName")], W.withReal(and(WEB, ev(["car_lookup", "car_save", "car_unsave", "lookup_failed", "web_visit", "web_install_click", "share_open", "share", "compare_open"])))));
await part("webFail", () => both([C("kind"), C("why")], W.withReal(and(WEB, ev(["lookup_failed"])))));
await part("webDur", () => both([C("dur")], W.withReal(and(WEB, ev(["car_lookup"])))));
await part("webOs", () => both([D("operatingSystem"), D("eventName")], W.withReal(and(WEB, ev(["web_visit", "car_lookup", "web_install_click"])))));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/r1512.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "local") + "\n");
console.log("written, encrypted; parts with errors:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
