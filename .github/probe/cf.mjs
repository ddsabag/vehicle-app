// 24.12.2026 one-off, READ ONLY (ops part of the full check): Cloudflare zone and Workers settings, usage against the free tier, the
// GitHub Pages certificate as GitHub sees it, token expiry by name, and mail delivery rates. Only GET requests and the Cloudflare
// analytics read. Everything is encrypted with .github/seo-data.pub.pem; the log prints only how many checks ran.
import crypto from "node:crypto"; import fs from "node:fs"; import tls from "node:tls"; import dns from "node:dns/promises";
const E = process.env, out = { at: new Date().toISOString(), pages: {}, cf: {}, tokens: {}, brevo: {}, origin: {} };
const T = (ms = 20000) => AbortSignal.timeout(ms);
const safe = async fn => { try { return await fn(); } catch (e) { return { error: String(e && e.message || e).slice(0, 200) }; } };
const DOMAIN = "luchit.app", REPO = E.GITHUB_REPOSITORY;
const clean = t => { const raw = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(raw); return b ? b[1] : raw.replace(/[\s\p{Cf}]/gu, ""); };
const acc = String(E.CF_ACCOUNT_ID || "").trim();

// GitHub's own view of the Pages certificate and the domain's health
const ghGet = async (tok, p) => { const x = await fetch("https://api.github.com" + p, { headers: { authorization: "Bearer " + String(tok || "").trim(), accept: "application/vnd.github+json" }, signal: T() }); return { status: x.status, body: await x.json().catch(() => null), exp: x.headers.get("github-authentication-token-expiration") }; };
for (const nm of ["GITHUB_TOKEN", "PAGES_ADMIN_TOKEN"]) {
  out.pages[nm] = await safe(async () => { const r = await ghGet(E[nm], `/repos/${REPO}/pages`); const j = r.body || {}; return { status: r.status, cname: j.cname, https_enforced: j.https_enforced, https_certificate: j.https_certificate, build_type: j.build_type, protected_domain_state: j.protected_domain_state, pending: j.pending_domain_unverified_at, message: j.message }; });
  out.pages[nm + ":health"] = await safe(async () => { const r = await ghGet(E[nm], `/repos/${REPO}/pages/health`); return { status: r.status, body: r.body }; });
}
// the certificate GitHub's own servers hand out for the domain
for (const ip of ["185.199.108.153", "185.199.109.153", "185.199.110.153", "185.199.111.153"]) for (const h of [DOMAIN, "www." + DOMAIN]) {
  out.origin[ip + " " + h] = await safe(() => new Promise((res, rej) => { const s = tls.connect({ host: ip, port: 443, servername: h, timeout: 15000, rejectUnauthorized: false }, () => { const c = s.getPeerCertificate(); res({ ok: s.authorized, err: s.authorizationError || null, cn: c.subject && c.subject.CN, san: c.subjectaltname, from: c.valid_from, to: c.valid_to, issuer: c.issuer && c.issuer.CN }); s.end(); }); s.on("error", rej); s.on("timeout", () => { s.destroy(); rej(new Error("timeout")); }); }));
}

for (const [nm, tok] of [["CF_API_TOKEN", clean(E.CF_API_TOKEN)], ["CLOUDFLARE_API_TOKEN", clean(E.CLOUDFLARE_API_TOKEN)]]) {
  if (!tok) { out.tokens[nm] = "not set"; continue; }
  const cf = async p => { const x = await fetch("https://api.cloudflare.com/client/v4" + p, { headers: { authorization: "Bearer " + tok }, signal: T() }); const j = await x.json().catch(() => ({})); return { http: x.status, success: j.success, errors: (j.errors || []).map(e => e.code + " " + e.message).slice(0, 3), result: j.result }; };
  const v = await safe(() => cf("/user/tokens/verify")); out.tokens[nm] = { http: v.http, status: v.result && v.result.status, expires_on: v.result && v.result.expires_on };
  const o = out.cf[nm] = {};
  const zones = await safe(() => cf(`/zones?name=${DOMAIN}`)), z = zones.result && zones.result[0]; o.zone = z ? { status: z.status, plan: z.plan && z.plan.name, paused: z.paused, permissions: z.permissions } : { http: zones.http };
  if (z) {
    const all = await safe(() => cf(`/zones/${z.id}/settings`)); o.settings = Array.isArray(all.result) ? Object.fromEntries(all.result.map(x => [x.id, x.value])) : { http: all.http, errors: all.errors };
    for (const s of ["ssl", "ssl_automatic_mode", "origin_max_http_version", "min_tls_version", "always_use_https", "security_header", "ech", "replace_insecure_js", "speed_brain", "fonts", "aegis"]) { const x = await safe(() => cf(`/zones/${z.id}/settings/${s}`)); o["set:" + s] = x.result ? x.result : { http: x.http, errors: x.errors }; }
    const u = await safe(() => cf(`/zones/${z.id}/ssl/universal/settings`)); o.universal = u.result || { http: u.http, errors: u.errors };
    const rec = await safe(() => cf(`/zones/${z.id}/ssl/recommendation`)); o.ssl_recommendation = rec.result || { http: rec.http, errors: rec.errors };
    const routes = await safe(() => cf(`/zones/${z.id}/workers/routes`)); o.routes = routes.result ? routes.result.map(x => ({ pattern: x.pattern, script: x.script, fail_open: x.request_limit_fail_open })) : { http: routes.http };
    for (const [k, p] of [["dnssec", "dnssec"], ["page_rules", "pagerules"], ["rulesets", "rulesets"], ["bot", "bot_management"], ["hold", "hold"]]) { const x = await safe(() => cf(`/zones/${z.id}/${p}`)); o[k] = x.result ? (Array.isArray(x.result) ? x.result.map(q => ({ phase: q.phase, kind: q.kind, name: q.name, id: undefined, status: q.status, targets: q.targets, actions: q.actions })) : x.result) : { http: x.http, errors: x.errors }; }
  }
  if (!acc) continue;
  const sc = await safe(() => cf(`/accounts/${acc}/workers/scripts`)); o.scripts = Array.isArray(sc.result) ? sc.result.map(x => ({ id: x.id, modified_on: x.modified_on, usage_model: x.usage_model, compatibility_date: x.compatibility_date })) : { http: sc.http };
  if (Array.isArray(o.scripts)) for (const s of o.scripts) {
    const [sch, sub, st] = await Promise.all([safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/schedules`)), safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/subdomain`)), safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/settings`))]);
    s.schedules = sch.result ? (sch.result.schedules || []).map(x => x.cron) : { http: sch.http }; s.workers_dev = sub.result || { http: sub.http };
    s.bindings = st.result && st.result.bindings ? st.result.bindings.map(b => b.type + ":" + b.name) : { http: st.http }; s.observability = st.result ? st.result.observability : null; s.limits = st.result ? st.result.limits : null;
  }
  const as = await safe(() => cf(`/accounts/${acc}/workers/account-settings`)); o.account_settings = as.result || { http: as.http, errors: as.errors };
  const subs = await safe(() => cf(`/accounts/${acc}/subscriptions`)); o.subscriptions = subs.result ? subs.result.map(x => ({ product: x.rate_plan && x.rate_plan.id, state: x.state })) : { http: subs.http, errors: subs.errors };
  const gql = async (query, variables) => { const x = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: T(45000) }); return x.json(); };
  const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), until = new Date().toISOString().slice(0, 10), vars = { a: acc, s: since, u: until };
  o.workers_daily = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:10000,filter:{date_geq:$s,date_leq:$u}){sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99 cpuTimeP999 wallTimeP99} max{cpuTime} dimensions{date scriptName status}}}}}`, vars); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].workersInvocationsAdaptive; });
  if (!Array.isArray(o.workers_daily)) o.workers_daily2 = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:10000,filter:{date_geq:$s,date_leq:$u}){sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99 wallTimeP99} dimensions{date scriptName status}}}}}`, vars); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].workersInvocationsAdaptive; });
  o.scheduled = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsScheduled(limit:10000,filter:{date_geq:$s,date_leq:$u}){scriptName status cpuTimeUs scheduledDatetime}}}}`, vars); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : (() => { const m = {}; for (const x of j.data.viewer.accounts[0].workersInvocationsScheduled) { const k = x.scriptName + "|" + x.status; const q = m[k] = m[k] || { n: 0, max: 0, over10: 0, over30: 0 }; q.n++; q.max = Math.max(q.max, x.cpuTimeUs); if (x.cpuTimeUs > 10000) q.over10++; if (x.cpuTimeUs > 30000) q.over30++; } return m; })(); });
  o.kv_daily = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){kvOperationsAdaptiveGroups(limit:10000,filter:{date_geq:$s,date_leq:$u}){sum{requests} dimensions{date actionType}}}}}`, vars); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].kvOperationsAdaptiveGroups; });
}
// GitHub tokens by name: validity and the expiry GitHub states
for (const nm of ["GH_DISPATCH_TOKEN", "HISTORY_TOKEN", "PAGES_ADMIN_TOKEN"]) out.tokens[nm] = E[nm] ? await safe(async () => { const r = await ghGet(E[nm], "/rate_limit"); return { http: r.status, expiration: r.exp }; }) : "not set";
// Brevo, rates and plan only: remaining credits of today, sender domains, delivery of the last 30 days, campaigns sent
const bk = E.BREVO_API_KEY || E.BREVO_KEY;
if (bk) {
  const b = async p => { const x = await fetch("https://api.brevo.com/v3" + p, { headers: { "api-key": bk, accept: "application/json" }, signal: T() }); return { http: x.status, body: await x.json().catch(() => null) }; };
  const d = n => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10);
  out.brevo.account = await safe(async () => { const r = await b("/account"); return { http: r.http, plan: r.body && r.body.plan }; });
  out.brevo.domains = await safe(async () => { const r = await b("/senders/domains"); return (r.body.domains || []).map(x => ({ domain: x.domain_name, authenticated: x.authenticated, verified: x.verified })); });
  out.brevo.senders = await safe(async () => { const r = await b("/senders"); return (r.body.senders || []).map(x => ({ domain: String(x.email || "").split("@")[1], active: x.active })); });
  out.brevo.stats30 = await safe(async () => { const r = await b(`/smtp/statistics/aggregatedReport?startDate=${d(30)}&endDate=${d(0)}`); return r.body; });
  out.brevo.byday = await safe(async () => { const r = await b(`/smtp/statistics/reports?startDate=${d(29)}&endDate=${d(0)}&limit=30`); return r.body; });
  out.brevo.campaigns = await safe(async () => { const r = await b(`/emailCampaigns?status=sent&limit=20&sort=desc`); return { http: r.http, count: r.body && r.body.count, list: ((r.body && r.body.campaigns) || []).map(c => ({ sent: c.sentDate, stats: c.statistics && c.statistics.globalStats, type: c.type })) }; });
  out.brevo.lists = await safe(async () => { const r = await b("/contacts/lists?limit=50"); return ((r.body && r.body.lists) || []).map(l => ({ id: l.id, total: l.uniqueSubscribers ?? l.totalSubscribers, black: l.totalBlacklisted })); });
}
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const env = JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
console.log("checks done:", Object.keys(out.origin).length, "origin reads,", Object.keys(out.tokens).length, "token reads");
const b64 = Buffer.from(env).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log("ENC64 " + b64.slice(i, i + 4000));
