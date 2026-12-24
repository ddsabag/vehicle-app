// One-off (probe-perf branch, not for main), 24.12.2026 for the product thread: what part of the iPhone visitors runs iOS before 16.4.
// Read-only: Cloudflare's own request counts by browser string (last days), and GA4 by OS version before and after 11.10. Encrypted; the log has no numbers.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, SA = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON), PROP = "557990379";
const clean = t => { const r = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(r); return b ? b[1] : r.replace(/[^A-Za-z0-9_-]/g, ""); };
const TOK = { a: clean(E.CF_API_TOKEN), b: clean(E.CLOUDFLARE_API_TOKEN) };
const out = { generated: new Date().toISOString(), parts: {} };
const part = async (k, fn) => { try { out.parts[k] = await fn(); console.log(k, "ok"); } catch (e) { out.parts[k] = { error: String(e.message || e).replace(/[A-Za-z0-9_-]{30,}/g, "***").slice(0, 500) }; console.log(k, "failed", String(e.message || e).replace(/[A-Za-z0-9_-]{30,}/g, "***").replace(/\d/g, "#").slice(0, 200)); } };
const gql = async (tok, query, variables) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(30e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 400)); return j.data; };
const zone = {};
for (const k of Object.keys(TOK)) await part("zone_" + k, async () => { const r = await fetch("https://api.cloudflare.com/client/v4/zones?name=luchit.app", { headers: { authorization: "Bearer " + TOK[k] }, signal: AbortSignal.timeout(15e3) }); const j = await r.json(); zone[k] = j.result?.[0]?.id || null; return { ok: r.ok, seen: !!zone[k], plan: j.result?.[0]?.plan?.name || null, errors: j.errors || null }; });
const Z = zone.a || zone.b;
if (Z) for (const k of Object.keys(TOK)) {
  await part("settings_" + k, () => gql(TOK[k], "query($z:string!){viewer{zones(filter:{zoneTag:$z}){settings{httpRequestsAdaptiveGroups{enabled maxDuration maxNumberOfFields maxPageSize notOlderThan availableFields}}}}}", { z: Z }));
  const now = Date.now(), H = 3600e3;
  for (let d = 0; d < 7; d++) { const b = new Date(now - d * 24 * H).toISOString().slice(0, 19) + "Z", a = new Date(now - (d + 1) * 24 * H + 1000).toISOString().slice(0, 19) + "Z";
    await part("ua_" + k + "_" + d, () => gql(TOK[k], "query($z:string!,$f:ZoneHttpRequestsAdaptiveGroupsFilter_InputObject){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(filter:$f,limit:5000,orderBy:[count_DESC]){count sum{visits} dimensions{userAgent clientRequestPath edgeResponseStatus}}}}}",
      { z: Z, f: { AND: [{ datetime_geq: a, datetime_lt: b }, { OR: [{ userAgent_like: "%iPhone%" }, { userAgent_like: "%iPad%" }] }, { OR: [{ clientRequestPath_like: "/app.%.js" }, { clientRequestPath: "/" }] }] } }));
    await part("os_" + k + "_" + d, () => gql(TOK[k], "query($z:string!,$f:ZoneHttpRequestsAdaptiveGroupsFilter_InputObject){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(filter:$f,limit:5000,orderBy:[count_DESC]){count dimensions{userAgentOS userAgentBrowser}}}}}",
      { z: Z, f: { AND: [{ datetime_geq: a, datetime_lt: b }, { clientRequestPath_like: "/app.%.js" }] } })); }
}
const b64 = x => Buffer.from(x).toString("base64url");
const tok = async () => { const n = Math.floor(Date.now() / 1000), h = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })), c = b64(JSON.stringify({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: n, exp: n + 3600 }));
  const s = crypto.createSign("RSA-SHA256").update(h + "." + c).sign(SA.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: h + "." + c + "." + s }) }); if (!r.ok) throw new Error("google auth " + r.status); return (await r.json()).access_token; };
const T = await tok();
const ga = async body => { const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${PROP}:runReport`, { method: "POST", headers: { authorization: "Bearer " + T, "content-type": "application/json" }, body: JSON.stringify(body) }); if (!r.ok) throw new Error("ga4 " + r.status + " " + (await r.text()).slice(0, 200)); const j = await r.json(); return (j.rows || []).map(x => [...(x.dimensionValues || []).map(v => v.value), ...(x.metricValues || []).map(v => +v.value)]); };
const f = (n, v) => ({ filter: { fieldName: n, stringFilter: { value: v } } }), WEB = f("platform", "web");
for (const [k, a, b] of [["before", "2026-08-01", "2026-10-10"], ["after", "2026-10-11", "2026-12-23"], ["last28", "2026-11-26", "2026-12-23"]]) {
  await part("ga_" + k, () => ga({ dateRanges: [{ startDate: a, endDate: b }], dimensions: [{ name: "operatingSystem" }, { name: "operatingSystemVersion" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }], dimensionFilter: { andGroup: { expressions: [WEB, { filter: { fieldName: "eventName", inListFilter: { values: ["web_visit", "car_lookup", "page_view", "first_visit"] } } }] } }, limit: 10000 }));
  await part("gab_" + k, () => ga({ dateRanges: [{ startDate: a, endDate: b }], dimensions: [{ name: "operatingSystem" }, { name: "browser" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: { andGroup: { expressions: [WEB, { filter: { fieldName: "eventName", inListFilter: { values: ["web_visit"] } } }] } }, limit: 10000 })); }
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/ios.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "local") + "\n"); console.log("written, encrypted");
