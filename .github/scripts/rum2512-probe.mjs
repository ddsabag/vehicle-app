// probe-perf branch only, never main. 25.12.2026, measurement thread (second round of the check, Dudu 25.12 05:24 UTC): what kind of device and from
// which country the page loads came in the minutes when one visit checked many cars, and whether the owner's own /live screen was open in the same
// minutes. Cloudflare's visit counter only (no address, no plate in it), read-only; the answer goes out encrypted with .github/seo-data.pub.pem.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const SITES = JSON.parse(/const CF_SITES = (\[[^\]]*\])/.exec(fs.readFileSync(E.M_DIR + "/worker/live/worker.js", "utf8"))[1].replace(/'/g, '"'));
const ask = async (dims, from, to, extra = {}, limit = 5000) => {
  const query = `query($acc:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){rumPageloadEventsAdaptiveGroups(filter:$f,limit:${limit},orderBy:[${dims.split(" ")[0]}_ASC]){count sum{visits} avg{sampleInterval} dimensions{${dims}}}}}}`;
  const f = { AND: [{ datetime_geq: from, datetime_lt: to }, { siteTag_in: SITES }, extra] };
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f } }), signal: AbortSignal.timeout(30e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].rumPageloadEventsAdaptiveGroups.map(x => [...dims.split(" ").map(k => x.dimensions[k]), Math.round(x.sum.visits), x.count, x.avg?.sampleInterval]);
};
const out = { generated: new Date().toISOString(), parts: {} };
const part = async (k, f) => { try { out.parts[k] = await f(); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } console.log(k, Array.isArray(out.parts[k]) ? "ok" : "error"); };
const M = "datetimeMinute countryName userAgentOS userAgentBrowser deviceType refererHost";
const site = { requestPath_notlike: "/live%" };
// who opens the main page: every load of 18 to 24.12 by minute with its country, system, browser and where it came from (exact rows), and the two
// windows of 28 days by the same kinds (a sample of one in ten there). The page's path is only "the main page" or "another page"; no address, no plate.
const J = "datetimeMinute countryName userAgentOS userAgentBrowser deviceType refererHost";
const home = { AND: [site, { requestPath: "/" }] }, rest = { AND: [site, { requestPath_neq: "/" }] };
const z = (d, h) => new Date(Date.parse(d + "T00:00:00Z") + h * 36e5).toISOString().slice(0, 19) + "Z";
for (const d of ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]) {
  await part("home" + d, () => ask(J, z(d, -2), z(d, 22), home, 9000)); await part("rest" + d, () => ask(J, z(d, -2), z(d, 22), rest, 9000)); }
const K = "date countryName userAgentOS userAgentBrowser deviceType refererHost";
const week = async (k, from) => { for (let i = 0; i < 4; i++) await part(k + i, () => ask(K, z(from, 24 * 7 * i - 2), z(from, 24 * 7 * (i + 1) - 2), home, 9000)); };
await week("now", "2026-11-26"); await week("before", "2026-10-29");
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/rum.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
