// One-off (probe-perf branch, not for main), 24.12.2026 for the measurement thread: how many visits to the home page come from outside Israel or from
// systems that name themselves as nothing, by the referring site. The site's own count (Google Analytics) carries no country, so this says how much of
// "came in and did not check a car" can be link scanners and not people. Read-only (Cloudflare's analytics API), nothing asks luchit.app.
// Encrypted with .github/seo-data.pub.pem; the log has no numbers.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env, tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const W = fs.readFileSync(E.M_DIR + "/worker/live/worker.js", "utf8"), SITES = JSON.parse(/const CF_SITES = (\[[^\]]*\])/.exec(W)[1].replace(/'/g, '"'));
const day = k => new Date(Date.now() + k * 864e5).toISOString().slice(0, 10);
async function rum(dims, from, to, extra = {}, limit = 1000) {
  const q = `query($acc:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){rumPageloadEventsAdaptiveGroups(filter:$f,limit:${limit},orderBy:[sum_visits_DESC]){count sum{visits} avg{sampleInterval} dimensions{${dims}}}}}}`;
  const f = { AND: [{ datetime_geq: from + "T22:00:00Z", datetime_lt: to + "T22:00:00Z" }, { siteTag_in: SITES }, { requestPath_notlike: "/live%" }, { userAgentBrowser_neq: "ChromeHeadless" }, extra] };
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query: q, variables: { acc, f } }), signal: AbortSignal.timeout(30e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].rumPageloadEventsAdaptiveGroups.map(x => [...dims.split(" ").map(k => x.dimensions[k]), Math.round(x.sum.visits), x.count, x.avg?.sampleInterval]);
}
const out = { generated: new Date().toISOString(), parts: {} }, part = async (k, f) => { try { out.parts[k] = await f(); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } console.log(k, Array.isArray(out.parts[k]) ? "rows " + out.parts[k].length : "error"); };
const home = { requestPath: "/" }, notHome = { requestPath_neq: "/" };
// Israel days: from the evening before, 22:00 UTC (winter time)
for (const [n, a, b] of [["w1", "2026-12-16", "2026-12-23"], ["w2", "2026-12-09", "2026-12-16"], ["d28", "2026-11-25", "2026-12-23"]]) {
  await part(n + "_home_country", () => rum("countryName", a, b, home));
  await part(n + "_home_ref", () => rum("countryName refererHost", a, b, home));
  await part(n + "_home_os", () => rum("countryName userAgentOS deviceType", a, b, home));
  await part(n + "_other_country", () => rum("countryName", a, b, notHome));
  await part(n + "_bot", () => rum("bot countryName", a, b));
}
await part("days", () => rum("date countryName", "2026-11-25", "2026-12-23", home));
await part("fbmix", () => rum("refererHost userAgentOS userAgentBrowser countryName", "2026-11-25", "2026-12-23", { AND: [home, { refererHost_like: "%facebook%" }] }));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/rum2412.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
