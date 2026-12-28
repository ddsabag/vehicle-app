// probe-perf branch only, never main. Measurement thread, 25.12.2026 (Dudu 25.12 05:24 UTC): is the week's number of car checks a number of people?
// Reads, for the two weeks in .github/whose-checks.json: the site's checks by minute, how many checks one page load or one phone made, the phones'
// models and countries (Google Analytics), and every page load by minute with its device, country and Cloudflare's machine mark (one question a day:
// a longer range is answered from a sample). Since 28.12 also the pages beside the main one: which kind of page people from Israel opened, and from which of
// them they went on to the main page (the path of the referring page; it carries no query, and a path with six digits in a row is folded to "other" here,
// so no plate can leave the run). Read-only; the answer goes out encrypted with .github/seo-data.pub.pem. The log has part names only.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, W = JSON.parse(fs.readFileSync(".github/whose-checks.json", "utf8")), sleep = ms => new Promise(r => setTimeout(r, ms));
for (const k of ["from", "to", "prevFrom", "prevTo"]) if (!/^20\d\d-\d\d-\d\d$/.test(W[k] || "")) throw new Error("no date: " + k);
const out = { generated: new Date().toISOString(), week: W, parts: {} };
const part = async (k, f) => { try { out.parts[k] = await f(); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } console.log(k, Array.isArray(out.parts[k]) ? "ok" : "failed"); };
// ---- Google Analytics
const SA = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON), b64 = o => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000);
const body = b64({ alg: "RS256", typ: "JWT" }) + "." + b64({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 });
const T = (await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: body + "." + crypto.createSign("RSA-SHA256").update(body).sign(SA.private_key).toString("base64url") }) })).json()).access_token;
if (!T) throw new Error("no token");
const ga = async (method, b, ver = "v1beta") => { for (let i = 0; ; i++) {
  const r = await fetch(`https://analyticsdata.googleapis.com/${ver}/properties/557990379:${method}`, { method: "POST", headers: { authorization: "Bearer " + T, "content-type": "application/json" }, body: JSON.stringify(b) });
  if (r.ok) { const j = await r.json(), t = j.funnelTable || j; if ((j.metadata || t.metadata || {}).samplingMetadatas) throw new Error("sampled"); return (t.rows || []).map(x => [...(x.dimensionValues || []).map(v => v.value), ...(x.metricValues || []).map(v => +v.value)]); }
  if ((r.status === 429 || r.status >= 500) && i < 4) { await sleep(8000 * (i + 1)); continue; } throw new Error("ga " + r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 200)); } };
const is = (f, v) => ({ filter: { fieldName: f, stringFilter: { value: v } } }), any = (...v) => ({ filter: { fieldName: "eventName", inListFilter: { values: v } } }), and = (...x) => ({ andGroup: { expressions: x } });
const rep = (a, b, dims, flt) => ga("runReport", { dateRanges: [{ startDate: a, endDate: b }], dimensions: dims.map(name => ({ name })), metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: flt, limit: 100000 });
// ten steps of the same event: how many page loads (site) or phones (app) made at least 1, 2 ... 10 checks
const ff = (f, v) => ({ funnelFieldFilter: { fieldName: f, stringFilter: { value: v } } });
const ten = (a, b, web) => ga("runFunnelReport", { dateRanges: [{ startDate: a, endDate: b }], funnel: { isOpenFunnel: false, steps: Array.from({ length: 10 }, (_, i) => ({ name: "n" + String(i + 1).padStart(2, "0"), isDirectlyFollowedBy: false, filterExpression: { andGroup: { expressions: [{ funnelEventFilter: { eventName: "car_lookup" } }, ff("platform", web ? "web" : "Android"), ...(web ? [] : [ff("countryId", "IL")])] } } })) } }, "v1alpha");
for (const [k, a, b] of [["w", W.from, W.to], ["p", W.prevFrom, W.prevTo]]) {
  await part(k + "Site", () => rep(a, b, ["dateHourMinute", "eventName", "customEvent:src"], and(is("platform", "web"), any("car_lookup", "lookup_failed", "demo_open"))));
  await part(k + "App", () => rep(a, b, ["countryId", "mobileDeviceBranding", "mobileDeviceModel", "appVersion"], and(is("platform", "Android"), any("car_lookup"))));
  await part(k + "AppDay", () => rep(a, b, ["date", "mobileDeviceModel", "operatingSystemVersion"], and(is("platform", "Android"), is("countryId", "IL"), any("car_lookup"))));
  await part(k + "SiteTen", () => ten(a, b, true)); await part(k + "AppTen", () => ten(a, b, false)); }
// ---- Cloudflare's visit counter, day by day
const tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const SITES = JSON.parse(/const CF_SITES = (\[[^\]]*\])/.exec(fs.readFileSync(E.M_DIR + "/worker/live/worker.js", "utf8"))[1].replace(/'/g, '"'));
const D = "datetimeMinute countryName userAgentOS userAgentBrowser deviceType bot";
const fold = v => /\d{6,}/.test(String(v)) ? "other" : v;
const loads = async (from, to, D, more) => { const query = `query($acc:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){rumPageloadEventsAdaptiveGroups(filter:$f,limit:9000,orderBy:[datetimeMinute_ASC]){count avg{sampleInterval} dimensions{${D}}}}}}`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f: { AND: [{ datetime_geq: from, datetime_lt: to }, { siteTag_in: SITES }, { requestPath_notlike: "/live%" }, ...more] } } }), signal: AbortSignal.timeout(30e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || "").slice(0, 200));
  return j.data.viewer.accounts[0].rumPageloadEventsAdaptiveGroups.map(x => [...D.split(" ").map(k => fold(x.dimensions[k])), x.count, x.avg?.sampleInterval]); };
// a day of Israel, as two moments of UTC (winter +2, summer +3, taken from the clock itself)
const off = d => { const p = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date(d + "T00:00:00Z")); return +p; };
// the counter sometimes answers a day with nothing, or from a sample, and gives the exact answer a moment later: ask again, then once in quarters of a
// day. Exact rows are kept for about a week only, so a week is read on the Sunday right after it; an older day stays a sample and the answer says so
const good = r => r.length > 0 && r.every(x => x.at(-1) === 1), iso = x => new Date(x).toISOString().slice(0, 19) + "Z";
const exact = async (a, b, dims = D, more = []) => { let r = []; for (let i = 0; i < 3; i++) { r = await loads(a, b, dims, more); if (good(r)) return r; await sleep(3000); }
  const q = [], A = Date.parse(a), s = (Date.parse(b) - A) / 4; for (let i = 0; i < 4; i++) q.push(...await loads(iso(A + i * s), iso(A + (i + 1) * s), dims, more)); return good(q) || !r.length ? q : r; };
for (let t = Date.parse(W.from + "T00:00:00Z"); t <= Date.parse(W.to + "T00:00:00Z"); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10), h = off(d), z = x => new Date(x - h * 36e5).toISOString().slice(0, 19) + "Z"; await part("day" + d, () => exact(z(t), z(t + 864e5)));
  await part("pages" + d, () => exact(z(t), z(t + 864e5), "datetimeMinute countryName requestPath", [{ requestPath_neq: "/" }]));
  await part("onward" + d, () => exact(z(t), z(t + 864e5), "datetimeMinute countryName refererPath", [{ requestPath: "/" }, { refererHost: "luchit.app" }])); }
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/whose.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; failed:", Object.keys(out.parts).filter(k => out.parts[k].error).join(", ") || "none");
