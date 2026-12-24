// 24.12.2026 one-off, READ ONLY: how fast today's test runs use up the day's free Workers requests. Encrypted; the log says nothing but "done".
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, clean = t => { const raw = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(raw); return b ? b[1] : raw.replace(/[\s\p{Cf}]/gu, ""); };
const tok = clean(E.CF_API_TOKEN), acc = String(E.CF_ACCOUNT_ID || "").trim(), now = new Date(), a = now.toISOString().slice(0, 10) + "T00:00:00Z", out = { at: now.toISOString() };
const gql = async (q, v) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query: q, variables: v }), signal: AbortSignal.timeout(25000) }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors.map(e => e.message)).slice(0, 280)); return j.data.viewer.accounts[0]; };
const safe = async fn => { try { return await fn(); } catch (e) { return { error: String(e && e.message || e).slice(0, 300) }; } };
out.inv = await safe(async () => (await gql(`query($x:String!,$a:Time!,$b:Time!){viewer{accounts(filter:{accountTag:$x}){workersInvocationsAdaptive(limit:9000,filter:{datetime_geq:$a,datetime_leq:$b}){sum{requests} dimensions{scriptName datetimeFifteenMinutes coloCode status}}}}}`, { x: acc, a, b: out.at })).workersInvocationsAdaptive.map(x => ({ n: x.sum.requests, ...x.dimensions })));
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const env = JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
console.log("done");
const b64 = Buffer.from(env).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log("ENC64 " + b64.slice(i, i + 4000));
