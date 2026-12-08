// Fake door read 8.12.2026 (measurement thread, probe-perf branch only, never main): the day-16 read of the inspection fake door as written in
// reports/fake-door-read-2026-11.md (12.11), website only, 23.11-7.12, and its side guard (saves per 100 checks, shares per 100 reports, by day
// from 26.10). The Worker's code is taken from main only for its GA4 reader and /live's own fake door read (fdRead). Read-only; the output is
// encrypted with .github/seo-data.pub.pem; the log says only which part answered. A run: a new last line in .github/fd0812-run.txt.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env;
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const NAMES = ["report", "REAL", "APP", "actsGet", "cfQuery", "ilDay", "addDays", "goalRows", "goalSide", "goalsGet", "gTick", "gView", "collect", "fdRead", "withReal"];
const have = NAMES.filter(n => new RegExp("(?:const|let|function)\\s+" + n + "\\b").test(WJS));
const src = WJS.replace("export default", "const _default =") + "\nexport { " + have.join(", ") + " };\n";
const tmp = E.W_TMP || "/tmp/fd0812-worker.mjs";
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
const END = "2026-12-07", WEB = eq("platform", "web");
// 1-4. /live's own read (unique users = page loads on the site, since the site sends no stable id) and the same counts by hand
await part("fdLive", () => W.fdRead(env, END));
await part("fdDay", () => W.report(env, { dateRanges: [{ startDate: "2026-11-23", endDate: END }], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "customEvent:place" }, { name: "customEvent:role" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: W.withReal(and(WEB, inList("eventName", ["inspect_fake_door", "inspect_fake_door_view"]))), limit: 2000 }).then(rows));
await part("fdAll", () => W.report(env, { dateRanges: [{ startDate: "2026-11-23", endDate: END }], dimensions: [{ name: "platform" }, { name: "eventName" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: inList("eventName", ["inspect_fake_door", "inspect_fake_door_view"]), limit: 100 }).then(rows));
await part("chkWin", () => W.report(env, { dateRanges: [{ startDate: "2026-11-23", endDate: END }], dimensions: [{ name: "customEvent:kind" }, { name: "customEvent:role" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: W.withReal(and(WEB, eq("eventName", "car_lookup"))), limit: 200 }).then(rows));
// side guard: web events by day from 4 weeks before the window
await part("guardDay", () => W.report(env, { dateRanges: [{ startDate: "2026-10-26", endDate: END }], dimensions: [{ name: "date" }, { name: "eventName" }, { name: "customEvent:kind" }],
  metrics: [{ name: "eventCount" }], dimensionFilter: W.withReal(and(WEB, inList("eventName", ["car_lookup", "car_save", "share", "share_open"]))), limit: 5000 }).then(rows));
await part("guardWin", () => W.report(env, { dateRanges: [{ startDate: "2026-10-26", endDate: "2026-11-22" }, { startDate: "2026-11-23", endDate: END }], dimensions: [{ name: "eventName" }],
  metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: W.withReal(and(WEB, inList("eventName", ["car_lookup", "car_save", "share", "share_open", "web_visit"]))), limit: 100 }).then(rows));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/fd.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "local") + "\n");
console.log("written, encrypted; parts with errors:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
