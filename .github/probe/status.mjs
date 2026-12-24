// 24.12.2026 one-off, READ ONLY (ops part of the full check): what visitors' requests were answered with in the last days (status codes,
// failing paths without their query), from Cloudflare's own analytics. Encrypted with .github/seo-data.pub.pem; the log prints counts of rows only.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, out = { at: new Date().toISOString() }, ZONE = "luchit.app", T = () => AbortSignal.timeout(25000);
const clean = t => { const raw = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(raw); return b ? b[1] : raw.replace(/[\s\p{Cf}]/gu, ""); };
const safe = async fn => { try { return await fn(); } catch (e) { return { error: String(e && e.message || e).slice(0, 300) }; } };
const acc = String(E.CF_ACCOUNT_ID || "").trim();
const tok = clean(E.CF_API_TOKEN), DAYS = 8;
const gql = async (query, variables) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: T() }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors.map(e => e.message)).slice(0, 280)); return j.data.viewer; };
const sub = async (dims, extra, a, b, more = {}) => (await gql(`query($x:String!,$a:Time!,$b:Time!){viewer{accounts(filter:{accountTag:$x}){workersSubrequestsAdaptiveGroups(limit:5000,filter:{datetime_geq:$a,datetime_leq:$b${extra}},orderBy:[sum_subrequests_DESC]){sum{subrequests} dimensions{${dims}}}}}}`, { x: acc, a, b, ...more })).accounts[0].workersSubrequestsAdaptiveGroups.map(x => ({ n: x.sum.subrequests, ...x.dimensions }));
out.days = {};
for (let i = 0; i < DAYS; i++) {
  const b = new Date(Date.now() - i * 864e5), a = new Date(b - 864e5 + 1000), d = out.days[i] = { from: a.toISOString() };
  d.hosts = await safe(() => sub("scriptName hostname httpResponseStatus requestOutcome", "", a, b));
  d.og404 = await safe(() => sub("coloCode datetimeHour hostname", `,scriptName:"luchit-og",httpResponseStatus:404`, a, b));
  d.og5xx = await safe(() => sub("coloCode datetimeFiveMinutes httpResponseStatus", `,scriptName:"luchit-og",httpResponseStatus_geq:500`, a, b));
  d.og0 = await safe(() => sub("coloCode datetimeHour requestOutcome", `,scriptName:"luchit-og",httpResponseStatus:0`, a, b));
  d.ogAll = await safe(() => sub("coloCode datetimeHour", `,scriptName:"luchit-og"`, a, b));
}
delete out.zid;
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const env = JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
console.log("done, days read:", Object.keys(out.days).length, "with errors:", Object.values(out.days).flatMap(d => Object.values(d)).filter(x => x && x.error).length);
const b64 = Buffer.from(env).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log("ENC64 " + b64.slice(i, i + 4000));
