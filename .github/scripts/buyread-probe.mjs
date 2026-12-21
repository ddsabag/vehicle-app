// One-off (probe-perf branch, not for main), 20.12.2026: the buy-path read for strategy (placement of the insurance-history step).
// 2.12-19.12, app (Android, Israel) and web apart: car checks by role, the buy tab and card, seller messages by act and infocar,
// buy steps by n and buy stages by stage and from; events and users. Reads GA4 only, at most 4 calls at once, a 429 retried. Business numbers never reach the log or the branch in clear: the JSON is encrypted with .github/seo-data.pub.pem.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env, PROP = "557990379";
const out = { generated: new Date().toISOString(), parts: {} }, log = (part, ok, why = "") => console.log(part, ok ? "ok" : "failed " + String(why).replace(/\d/g, "#").slice(0, 160));
const sa = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON || "null");
const b64 = b => Buffer.from(b).toString("base64url");
async function token() {
  const now = Math.floor(Date.now() / 1000), head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 }));
  const sig = crypto.createSign("RSA-SHA256").update(`${head}.${claim}`).sign(sa.private_key, "base64url");
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${sig}` }) });
  if (!r.ok) throw new Error("auth " + r.status);
  return (await r.json()).access_token;
}
const T = await token(), H = { authorization: "Bearer " + T, "content-type": "application/json" };
let on = 0; const q = [];
const slot = () => on < 4 ? (on++, Promise.resolve()) : new Promise(r => q.push(r)), free = () => { const n = q.shift(); if (n) n(); else on--; };
async function call(url, body) {
  for (let i = 0; ; i++) {
    await slot(); let r;
    try { r = await fetch(url, { method: "POST", body: JSON.stringify(body), headers: H, signal: AbortSignal.timeout(90000) }); } finally { free(); }
    if (r.status === 429 && i < 3) { await r.text().catch(() => ""); await new Promise(res => setTimeout(res, 5000 * (i + 1))); continue; }
    if (!r.ok) throw new Error(r.status + " " + (await r.text()).slice(0, 300));
    return r.json();
  }
}
async function part(name, fn) { try { out.parts[name] = await fn(); log(name, true); } catch (e) { out.parts[name] = { error: String(e.message || e).slice(0, 500) }; log(name, false, e.message || e); } }
const flat = j => ({ dims: (j.dimensionHeaders || []).map(h => h.name), mets: (j.metricHeaders || []).map(h => h.name), rows: (j.rows || []).map(r => [...(r.dimensionValues || []).map(v => v.value), ...r.metricValues.map(v => Number(v.value))]), rowCount: j.rowCount || 0 });
const ga = body => call(`https://analyticsdata.googleapis.com/v1beta/properties/${PROP}:runReport`, { limit: 100000, ...body }).then(flat);
const eq = (f, v) => ({ filter: { fieldName: f, stringFilter: { value: v } } }), inList = (f, values) => ({ filter: { fieldName: f, inListFilter: { values } } });
const and = (...x) => ({ andGroup: { expressions: x } });
const D = n => ({ name: n }), M = n => ({ name: n }), C = p => ({ name: "customEvent:" + p });
// 21.12 fifth use, for strategy's fleet-check pricing note: bulk_check 1.11-20.12 by platform, bulk_check by n on the site from 21.12
// (n buckets released 09:03 UTC), b2b_lead_submit since 1.10 by interest and business_type (the /business/ forms).
const APP = and(eq("platform", "Android"), eq("countryId", "IL")), REAL = { orGroup: { expressions: [eq("platform", "web"), eq("countryId", "IL")] } }, wr = f => and(f, REAL);
const TO = E.TO || "yesterday";
await Promise.all([
  part("bulk_before", () => ga({ dateRanges: [{ startDate: "2026-11-01", endDate: "2026-12-20" }], dimensions: [D("platform")], metrics: [M("eventCount"), M("totalUsers")], dimensionFilter: wr(eq("eventName", "bulk_check")) })),
  part("bulk_before_week", () => ga({ dateRanges: [{ startDate: "2026-11-01", endDate: "2026-12-20" }], dimensions: [D("isoYearIsoWeek"), D("platform")], metrics: [M("eventCount"), M("totalUsers")], dimensionFilter: wr(eq("eventName", "bulk_check")) })),
  part("bulk_n", () => ga({ dateRanges: [{ startDate: "2026-12-21", endDate: "today" }], dimensions: [D("dateHour"), D("platform"), C("n")], metrics: [M("eventCount"), M("totalUsers")], dimensionFilter: wr(eq("eventName", "bulk_check")) })),
  part("bulk_n_tot", () => ga({ dateRanges: [{ startDate: "2026-12-21", endDate: "today" }], dimensions: [D("platform"), C("n")], metrics: [M("eventCount"), M("totalUsers")], dimensionFilter: wr(eq("eventName", "bulk_check")) })),
  part("leads", () => ga({ dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [D("date"), C("interest"), C("business_type")], metrics: [M("eventCount")], dimensionFilter: eq("eventName", "b2b_lead_submit") })),
  part("leads_plain", () => ga({ dateRanges: [{ startDate: "2026-10-01", endDate: "today" }], dimensions: [D("date")], metrics: [M("eventCount")], dimensionFilter: eq("eventName", "b2b_lead_submit") })),
]);
const data = Buffer.from(JSON.stringify(out));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([c.update(data), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/buyread.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "") + "\n");
console.log("written, encrypted; parts with errors:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(",") || "none");
