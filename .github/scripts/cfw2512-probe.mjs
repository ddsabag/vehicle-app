// probe-perf branch only, never main. 25.12.2026, measurement thread (second round of the check, Dudu 25.12 05:24 UTC): how many outside calls one opening of
// /live really makes, as Cloudflare itself counted them, and which custom dimensions Google Analytics really holds. Read-only: Cloudflare's own log of the
// Workers' runs (no address, no content) and the list of dimensions. The answer goes out encrypted with .github/seo-data.pub.pem.
import crypto from "node:crypto"; import fs from "node:fs"; import { jwt } from "./ga4-admin.mjs";
const E = process.env, tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const ask = async (dims, f, order, limit = 10000) => {
  const query = `query($acc:String!,$f:AccountWorkersInvocationsAdaptiveFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){workersInvocationsAdaptive(filter:$f,limit:${limit},orderBy:[${order}_ASC]){sum{requests subrequests errors} avg{sampleInterval} dimensions{${dims}}}}}}`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f } }), signal: AbortSignal.timeout(40e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].workersInvocationsAdaptive.map(x => [...dims.split(" ").map(k => x.dimensions[k]), x.sum.requests, x.sum.subrequests, x.sum.errors, x.avg?.sampleInterval]);
};
const out = { generated: new Date().toISOString(), parts: {} };
const part = async (k, f) => { try { out.parts[k] = await f(); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } console.log(k, out.parts[k] && !out.parts[k].error ? "ok" : "error"); };
const days = []; for (let t = Date.now() - 8 * 864e5; t <= Date.now(); t += 864e5) days.push(new Date(t).toISOString().slice(0, 10));
const next = d => new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10) + "T00:00:00Z";
// every run of the dashboard's Worker, second by second, in halves of a day; a second with one run in it says what that one run asked for
for (const d of days) for (const [n, a, b] of [["a", d + "T00:00:00Z", d + "T08:00:00Z"], ["b", d + "T08:00:00Z", d + "T16:00:00Z"], ["c", d + "T16:00:00Z", next(d)]])
  await part("live-" + d + n, () => ask("datetime status", { scriptName: "luchit-live", datetime_geq: a, datetime_lt: b }, "datetime"));
// where the dashboard's outside calls went and how they were answered, by quarter of an hour: a 429 from Google is a question it refused because too many were asked in that hour
for (const d of days) await part("answers-" + d, async () => {
  const query = "query($acc:String!,$f:AccountWorkersSubrequestsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){workersSubrequestsAdaptiveGroups(filter:$f,limit:5000,orderBy:[datetimeFifteenMinutes_ASC]){sum{subrequests} dimensions{datetimeFifteenMinutes hostname httpResponseStatus}}}}}";
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f: { scriptName: "luchit-live", datetime_geq: d + "T00:00:00Z", datetime_lt: next(d) } } }), signal: AbortSignal.timeout(40e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].workersSubrequestsAdaptiveGroups.map(x => [x.dimensions.datetimeFifteenMinutes, x.dimensions.hostname, x.dimensions.httpResponseStatus, x.sum.subrequests]);
});
// the quarters of an hour in which Google refused: second by second, to see whether the first questions passed and the later ones did not (an allowance that ran out) or they are mixed (too many at once)
const gql = async (query, variables) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(40e3) }), j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300)); return j.data; };
await part("fields", async () => { const o = {}; for (const n of ["AccountWorkersSubrequestsAdaptiveGroups", "AccountWorkersSubrequestsAdaptiveGroupsSum", "AccountWorkersSubrequestsAdaptiveGroupsQuantiles", "AccountWorkersSubrequestsAdaptiveGroupsAvg", "AccountWorkersSubrequestsAdaptiveGroupsDimensions"]) o[n] = ((await gql('query($n:String!){__type(name:$n){fields{name}}}', { n })).__type?.fields || []).map(x => x.name); return o; });
for (const d of days) { const A = out.parts["answers-" + d]; if (!Array.isArray(A)) continue;
  for (const t of [...new Set(A.filter(x => x[2] === 429).map(x => x[0]))]) await part("refused-" + t, async () => (await gql("query($acc:String!,$f:AccountWorkersSubrequestsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){workersSubrequestsAdaptiveGroups(filter:$f,limit:5000,orderBy:[datetime_ASC]){sum{subrequests} dimensions{datetime hostname httpResponseStatus}}}}}",
    { acc, f: { scriptName: "luchit-live", datetime_geq: t, datetime_lt: new Date(Date.parse(t) + 9e5).toISOString().slice(0, 19) + "Z" } })).viewer.accounts[0].workersSubrequestsAdaptiveGroups.map(x => [x.dimensions.datetime, x.dimensions.hostname, x.dimensions.httpResponseStatus, x.sum.subrequests])); }
for (const d of days) await part("all-" + d, () => ask("scriptName status", { datetime_geq: d + "T00:00:00Z", datetime_lt: next(d) }, "scriptName", 200));
await part("dimensions", async () => {
  const sa = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON), t = await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt(sa, "https://www.googleapis.com/auth/analytics.readonly") }), signal: AbortSignal.timeout(30e3) })).json();
  if (!t.access_token) throw new Error("no token " + (t.error || ""));
  const get = async p => { const r = await fetch("https://analyticsadmin.googleapis.com/v1beta/properties/557990379/" + p + "?pageSize=200", { headers: { authorization: "Bearer " + t.access_token }, signal: AbortSignal.timeout(30e3) }); const j = await r.json(); if (!r.ok) throw new Error(p + " " + r.status + " " + JSON.stringify(j).slice(0, 200)); return j; };
  const d = await get("customDimensions"), m = await get("customMetrics"), k = await get("keyEvents");
  return { dims: (d.customDimensions || []).map(x => [x.parameterName, x.scope, x.displayName]), more: !!d.nextPageToken, metrics: (m.customMetrics || []).map(x => x.parameterName), keys: (k.keyEvents || []).map(x => x.eventName) };
});
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/cfw.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
