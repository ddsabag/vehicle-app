// probe-perf branch only, never main. 25.12.2026, measurement thread (second round of the check, Dudu 25.12 05:24 UTC).
// Read-only GA4 reports: the questions are in .github/ask2512.json (no numbers there), the answers go out encrypted with
// .github/seo-data.pub.pem. The log has part names only. Written from scratch, without the code of /live or of the 24.12 check.
import crypto from "node:crypto"; import fs from "node:fs";
const SA = JSON.parse(process.env.GA_SERVICE_ACCOUNT_JSON), PROP = "557990379", sleep = ms => new Promise(r => setTimeout(r, ms));
const part64 = o => Buffer.from(JSON.stringify(o)).toString("base64url");
async function token() {
  const now = Math.floor(Date.now() / 1000), body = part64({ alg: "RS256", typ: "JWT" }) + "." + part64({ iss: SA.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 });
  const sig = crypto.createSign("RSA-SHA256").update(body).sign(SA.private_key).toString("base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: body + "." + sig }) });
  const j = await r.json(); if (!j.access_token) throw new Error("no token"); return j.access_token;
}
const T = await token();
// a question with "sc" goes to Search Console (read-only too); every other one to the GA4 Data API
async function ask(q) {
  const url = q.sc ? "https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aluchit.app/searchAnalytics/query" : `https://analyticsdata.googleapis.com/${q.ver || "v1beta"}/properties/${PROP}:${q.method || "runReport"}`;
  for (let i = 0; ; i++) {
    const r = await fetch(url, { method: "POST", headers: { authorization: "Bearer " + T, "content-type": "application/json" }, body: JSON.stringify(q.sc || q.body) });
    if (r.ok) return r.json();
    const t = (await r.text()).replace(/\s+/g, " ").slice(0, 400);
    if ((r.status === 429 || r.status >= 500) && i < 4) { await sleep(8000 * (i + 1)); continue; }
    throw new Error(r.status + " " + t);
  }
}
// a table: header names and rows; a sampled or cut answer says so
const table = j => { if (j.responseAggregationType) return { dims: ["keys"], mets: ["clicks", "impressions", "ctr", "position"], n: (j.rows || []).length, meta: { by: j.responseAggregationType }, rows: (j.rows || []).map(x => [...(x.keys || []), x.clicks, x.impressions, x.ctr, x.position]) };
  const t = j.funnelTable || j; return { dims: (t.dimensionHeaders || []).map(x => x.name), mets: (t.metricHeaders || []).map(x => x.name), n: j.rowCount ?? (t.rows || []).length, meta: { sampling: (j.metadata || t.metadata || {}).samplingMetadatas || null, other: (j.metadata || {}).dataLossFromOtherRow || false, thresh: (j.metadata || {}).subjectToThresholding || false, ...(j.propertyQuota ? { quota: j.propertyQuota } : {}) },
  rows: (t.rows || []).map(x => [...(x.dimensionValues || []).map(v => v.value), ...(x.metricValues || []).map(v => +v.value)]) }; };
const qs = JSON.parse(fs.readFileSync(".github/ask2512.json", "utf8")), out = { generated: new Date().toISOString(), parts: {} }, names = Object.keys(qs).filter(k => k[0] !== "_");
let at = 0; await Promise.all([0, 1, 2, 3].map(async () => { while (at < names.length) { const k = names[at++]; try { out.parts[k] = table(await ask(qs[k])); console.log(k, "ok"); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 400) }; console.log(k, "failed", String(e.message || e).slice(0, 160)); } } }));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/ask.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; failed:", Object.keys(out.parts).filter(k => out.parts[k].error).join(", ") || "none");
