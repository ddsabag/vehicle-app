// One-off (probe-perf branch, not for main), 9.12.2026: replay main's release guard for 1.40.0 day 7 (findings compare and silent) and keep
// its rows, so measurement can name the silent events and read the compare finding. Reads GA4 only; the JSON is encrypted with
// .github/seo-data.pub.pem, the log says only which part answered. A run: a new last line in .github/rg0912-run.txt.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env, G = await import(E.RG_JS), PROP = "557990379";
const sa = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON || "null"), b64 = b => Buffer.from(b).toString("base64url"), now = Math.floor(Date.now() / 1000);
const head = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })), claim = b64(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 }));
const sig = crypto.createSign("RSA-SHA256").update(`${head}.${claim}`).sign(sa.private_key, "base64url");
const tr = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${sig}` }) });
const tok = (await tr.json()).access_token;
const rowsOf = j => (j.rows || []).map(r => [...r.dimensionValues.map(v => v.value), ...r.metricValues.map(v => Number(v.value))]);
const today = "2026-12-09", add = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const Q = G.queries(add(today, -45), add(today, -1)), S = {}, out = { today, parts: {} };
for (const [k, body] of Object.entries(Q)) {
  const r = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${PROP}:runReport`, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json(); S[k] = rowsOf(j); out.parts[k] = { dims: (j.dimensionHeaders || []).map(h => h.name), mets: (j.metricHeaders || []).map(h => h.name), rows: S[k] }; console.log(k, r.ok ? "ok" : "failed");
}
out.R = G.judge(S, today); try { out.text = G.text(out.R); } catch (e) { out.text = "text failed"; }
console.log("judged", out.R.state);
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/rg.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
