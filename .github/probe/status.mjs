// 24.12.2026 one-off, READ ONLY (ops part of the full check): what visitors' requests were answered with in the last days (status codes,
// failing paths without their query), from Cloudflare's own analytics. Encrypted with .github/seo-data.pub.pem; the log prints counts of rows only.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, out = { at: new Date().toISOString() }, ZONE = "luchit.app", T = () => AbortSignal.timeout(25000);
const clean = t => { const raw = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(raw); return b ? b[1] : raw.replace(/[\s\p{Cf}]/gu, ""); };
const safe = async fn => { try { return await fn(); } catch (e) { return { error: String(e && e.message || e).slice(0, 300) }; } };
const acc = String(E.CF_ACCOUNT_ID || "").trim();
for (const [nm, tok] of [["CF_API_TOKEN", clean(E.CF_API_TOKEN)], ["CLOUDFLARE_API_TOKEN", clean(E.CLOUDFLARE_API_TOKEN)]]) {
  if (!tok) continue;
  const o = out[nm] = { days: {} }, H = { authorization: "Bearer " + tok };
  const gql = async (query, variables) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { ...H, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: T() }); const j = await r.json(); if (j.errors) throw new Error(JSON.stringify(j.errors.map(e => e.message)).slice(0, 280)); return j.data.viewer || j.data; };
  const zone = (await safe(async () => (await (await fetch("https://api.cloudflare.com/client/v4/zones?name=" + ZONE, { headers: H, signal: T() })).json()).result?.[0]?.id));
  o.zone = typeof zone === "string" ? "read" : zone || "none"; const z = typeof zone === "string" ? zone : out.zid;
  if (typeof zone === "string") out.zid = zone;
  for (const t of ["AccountWorkersSubrequestsAdaptiveGroupsDimensions", "AccountWorkersInvocationsAdaptiveDimensions", "ZoneHttpRequestsAdaptiveGroupsDimensions", "AccountWorkersZoneInvocationsAdaptiveGroupsDimensions", "ZoneWorkersZoneInvocationsAdaptiveGroupsDimensions"])
    o["type:" + t] = await safe(async () => { const d = await gql(`{__type(name:"${t}"){fields{name}}}`, {}); return d.__type ? d.__type.fields.map(f => f.name).join(" ") : null; });
  for (let i = 0; i < 8; i++) {
    const b = new Date(Date.now() - i * 864e5), a = new Date(b - 864e5 + 1000), v = { z, a: a.toISOString(), b: b.toISOString() }, d = o.days[i] = { from: v.a };
    if (z) {
      d.status = await safe(async () => (await gql(`query($z:String!,$a:Time!,$b:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(limit:500,filter:{datetime_geq:$a,datetime_leq:$b},orderBy:[count_DESC]){count dimensions{edgeResponseStatus originResponseStatus cacheStatus requestSource}}}}}`, v)).zones[0].httpRequestsAdaptiveGroups.map(x => ({ n: x.count, ...x.dimensions })));
      d.bad = await safe(async () => (await gql(`query($z:String!,$a:Time!,$b:Time!){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(limit:400,filter:{datetime_geq:$a,datetime_leq:$b,edgeResponseStatus_geq:400,requestSource:"eyeball"},orderBy:[count_DESC]){count dimensions{edgeResponseStatus clientRequestPath clientRequestHTTPHost clientRequestHTTPMethodName}}}}}`, v)).zones[0].httpRequestsAdaptiveGroups.map(x => ({ n: x.count, ...x.dimensions })));
    }
    d.sub = await safe(async () => (await gql(`query($x:String!,$a:Time!,$b:Time!){viewer{accounts(filter:{accountTag:$x}){workersSubrequestsAdaptiveGroups(limit:500,filter:{datetime_geq:$a,datetime_leq:$b},orderBy:[sum_subrequests_DESC]){sum{subrequests} dimensions{scriptName httpResponseStatus cacheStatus}}}}}`, { x: acc, a: v.a, b: v.b })).accounts[0].workersSubrequestsAdaptiveGroups.map(x => ({ n: x.sum.subrequests, ...x.dimensions })));
  }
}
delete out.zid;
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const env = JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
console.log("done, days read:", Object.values(out).filter(x => x.days).map(x => Object.keys(x.days).length).join(" "));
const b64 = Buffer.from(env).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log("ENC64 " + b64.slice(i, i + 4000));
