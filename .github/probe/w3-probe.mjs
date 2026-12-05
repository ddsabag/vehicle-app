// 5.12.2026 one-off, READ ONLY (ops weekend audit W3): DNS, mail auth, TLS, domain renewal, GitHub Pages, Cloudflare zone and Workers
// settings, Workers and KV usage against the free tier, and token validity/expiry by name. Only GET requests (and the Cloudflare GraphQL
// analytics read). Nothing is sent to any person, nothing is changed. Every value is encrypted with .github/seo-data.pub.pem; the log
// prints only how many checks ran.
import crypto from "node:crypto"; import fs from "node:fs"; import dns from "node:dns/promises"; import tls from "node:tls";
const E = process.env, out = { at: new Date().toISOString(), dns: {}, tls: {}, http: {}, rdap: {}, ct: null, pages: null, cf: {}, tokens: {}, brevo: null, secrets: {} };
const T = (ms = 20000) => AbortSignal.timeout(ms);
const safe = async (fn) => { try { return await fn(); } catch (e) { return { error: String(e && e.message || e).slice(0, 200) }; } };
const DOMAIN = "luchit.app", HOSTS = ["luchit.app", "www.luchit.app", "api.luchit.app", "mail.luchit.app", "x.luchit.app", "go.luchit.app", "live.luchit.app"];
const r = new dns.Resolver(); r.setServers(["1.1.1.1", "8.8.8.8"]);
for (const [name, types] of [[DOMAIN, ["A", "AAAA", "NS", "MX", "TXT", "CAA", "SOA"]], ["_dmarc." + DOMAIN, ["TXT"]], ["_mta-sts." + DOMAIN, ["TXT"]], ["_smtp._tls." + DOMAIN, ["TXT"]], ["_github-pages-challenge-ddsabag." + DOMAIN, ["TXT"]]]) {
  out.dns[name] = {};
  for (const t of types) out.dns[name][t] = await safe(() => r.resolve(name, t));
}
for (const h of HOSTS.slice(1)) out.dns[h] = { A: await safe(() => r.resolve(h, "A")), CNAME: await safe(() => r.resolve(h, "CNAME")), TXT: await safe(() => r.resolve(h, "TXT")) };
out.dns.dkim = {};
for (const s of ["brevo1", "brevo2", "mail", "default", "google", "k1", "k2", "s1", "s2", "cf2024-1", "sendinblue", "mailjet", "smtp", "dkim", "selector1", "selector2"]) {
  const v = await safe(() => r.resolve(`${s}._domainkey.${DOMAIN}`, "TXT")); if (!v.error) out.dns.dkim[s] = v; else if (!/ENOTFOUND|ENODATA/.test(v.error)) out.dns.dkim[s] = v;
  const c = await safe(() => r.resolve(`${s}._domainkey.${DOMAIN}`, "CNAME")); if (!c.error) out.dns.dkim[s + ":cname"] = c;
}
out.dns.dnssec_ds = await safe(async () => (await fetch(`https://dns.google/resolve?name=${DOMAIN}&type=DS`, { signal: T() })).json());
out.dns.dnskey = await safe(async () => (await fetch(`https://dns.google/resolve?name=${DOMAIN}&type=DNSKEY&do=1`, { signal: T() })).json());
for (const h of HOSTS) {
  out.tls[h] = await safe(() => new Promise((res, rej) => {
    const s = tls.connect({ host: h, port: 443, servername: h, timeout: 15000 }, () => {
      const c = s.getPeerCertificate(true); const chain = []; let x = c; const seen = new Set();
      while (x && !seen.has(x.fingerprint256)) { seen.add(x.fingerprint256); chain.push({ subject: x.subject && x.subject.CN, issuer: x.issuer && (x.issuer.O + " / " + x.issuer.CN), valid_from: x.valid_from, valid_to: x.valid_to }); x = x.issuerCertificate; }
      res({ authorized: s.authorized, authError: s.authorizationError || null, protocol: s.getProtocol(), san: c.subjectaltname, chain }); s.end();
    }); s.on("error", rej); s.on("timeout", () => { s.destroy(); rej(new Error("timeout")); });
  }));
  out.http[h] = await safe(async () => { const x = await fetch("https://" + h + "/", { redirect: "manual", signal: T() }); const hd = {}; for (const k of ["location", "strict-transport-security", "content-security-policy", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy", "server", "cf-ray", "cache-control"]) { const v = x.headers.get(k); if (v) hd[k] = v.slice(0, 300); } return { status: x.status, headers: hd }; });
  out.http["http://" + h] = await safe(async () => { const x = await fetch("http://" + h + "/", { redirect: "manual", signal: T() }); return { status: x.status, location: x.headers.get("location") }; });
}
out.rdap = await safe(async () => { const j = await (await fetch("https://rdap.org/domain/" + DOMAIN, { signal: T(30000) })).json(); return { status: j.status, events: j.events, secureDNS: j.secureDNS, nameservers: (j.nameservers || []).map(n => n.ldhName), registrar: (j.entities || []).filter(e => (e.roles || []).includes("registrar")).map(e => (e.vcardArray && JSON.stringify(e.vcardArray[1].find(v => v[0] === "fn"))) || e.handle) }; });
out.ct = await safe(async () => { const j = await (await fetch(`https://crt.sh/?q=%25.${DOMAIN}&output=json&exclude=expired`, { signal: T(45000) })).json(); const m = {}; for (const c of j) for (const n of String(c.name_value).split("\n")) { m[n] = m[n] || { n: 0, issuers: new Set(), last: "" }; m[n].n++; m[n].issuers.add(c.issuer_name.replace(/.*O=([^,]+).*/, "$1")); if (c.not_after > m[n].last) m[n].last = c.not_after; } return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, { n: v.n, issuers: [...v.issuers], latest_not_after: v.last }])); });
out.pages = await safe(async () => { const x = await fetch(`https://api.github.com/repos/${E.GITHUB_REPOSITORY}/pages`, { headers: { authorization: "Bearer " + E.GITHUB_TOKEN, accept: "application/vnd.github+json" }, signal: T() }); const j = await x.json(); return { status: x.status, cname: j.cname, https_enforced: j.https_enforced, https_certificate: j.https_certificate, build_type: j.build_type, source: j.source, protected_domain_state: j.protected_domain_state, pending_domain_unverified_at: j.pending_domain_unverified_at }; });
// Cloudflare, read only
const clean = t => { const raw = String(t || ""), b = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(raw); return b ? b[1] : raw.replace(/[\s\p{Cf}]/gu, ""); };
const acc = String(E.CF_ACCOUNT_ID || "").trim();
for (const [nm, tok] of [["CF_API_TOKEN", clean(E.CF_API_TOKEN)], ["CLOUDFLARE_API_TOKEN", clean(E.CLOUDFLARE_API_TOKEN)]]) {
  if (!tok) { out.tokens[nm] = "not set"; continue; }
  const cf = async (p) => { const x = await fetch("https://api.cloudflare.com/client/v4" + p, { headers: { authorization: "Bearer " + tok }, signal: T() }); const j = await x.json().catch(() => ({})); return { http: x.status, success: j.success, errors: (j.errors || []).map(e => e.code + " " + e.message).slice(0, 3), result: j.result, info: j.result_info }; };
  const v = await safe(() => cf("/user/tokens/verify")); out.tokens[nm] = { http: v.http, status: v.result && v.result.status, expires_on: v.result && v.result.expires_on, not_before: v.result && v.result.not_before, errors: v.errors };
  const v2 = await safe(() => cf(`/accounts/${acc}/tokens/verify`)); out.tokens[nm + ":account"] = { http: v2.http, status: v2.result && v2.result.status, expires_on: v2.result && v2.result.expires_on, errors: v2.errors };
  const o = out.cf[nm] = {};
  const zones = await safe(() => cf(`/zones?name=${DOMAIN}`)); o.zone = zones.result && zones.result[0] ? { id_set: true, status: zones.result[0].status, plan: zones.result[0].plan && zones.result[0].plan.name, name_servers: zones.result[0].name_servers, paused: zones.result[0].paused, type: zones.result[0].type, activated_on: zones.result[0].activated_on } : { http: zones.http, errors: zones.errors };
  const zid = zones.result && zones.result[0] && zones.result[0].id;
  if (zid) {
    o.settings = {};
    for (const s of ["ssl", "always_use_https", "min_tls_version", "tls_1_3", "automatic_https_rewrites", "security_header", "opportunistic_encryption", "universal_ssl", "0rtt", "http3", "ipv6", "security_level", "browser_check", "email_obfuscation", "hotlink_protection", "development_mode"]) { const x = await safe(() => cf(`/zones/${zid}/settings/${s}`)); o.settings[s] = x.result ? x.result.value : { http: x.http, errors: x.errors }; }
    const dsec = await safe(() => cf(`/zones/${zid}/dnssec`)); o.dnssec = dsec.result ? { status: dsec.result.status } : { http: dsec.http, errors: dsec.errors };
    const rec = await safe(() => cf(`/zones/${zid}/dns_records?per_page=200`)); o.dns_records = rec.result ? rec.result.map(x => ({ type: x.type, name: x.name, content: x.type === "TXT" ? String(x.content).slice(0, 160) : x.content, proxied: x.proxied, ttl: x.ttl })) : { http: rec.http, errors: rec.errors };
    const routes = await safe(() => cf(`/zones/${zid}/workers/routes`)); o.routes = routes.result ? routes.result.map(x => ({ pattern: x.pattern, script: x.script })) : { http: routes.http, errors: routes.errors };
    const er = await safe(() => cf(`/zones/${zid}/email/routing`)); o.email_routing = er.result ? { enabled: er.result.enabled, status: er.result.status, skip_wizard: er.result.skip_wizard } : { http: er.http, errors: er.errors };
    const err = await safe(() => cf(`/zones/${zid}/email/routing/rules`)); o.email_rules = err.result ? err.result.map(x => ({ enabled: x.enabled, matchers: (x.matchers || []).map(m => m.type + (m.field ? ":" + m.field : "")), actions: (x.actions || []).map(a => a.type) })) : { http: err.http, errors: err.errors };
    const cert = await safe(() => cf(`/zones/${zid}/ssl/certificate_packs?status=all`)); o.cert_packs = cert.result ? cert.result.map(x => ({ type: x.type, status: x.status, hosts: x.hosts, authority: x.certificate_authority, validity_days: x.validity_days, expires: (x.certificates || []).map(c => c.expires_on) })) : { http: cert.http, errors: cert.errors };
    const pr = await safe(() => cf(`/zones/${zid}/page_rules`)); o.page_rules = pr.result ? pr.result.length : { http: pr.http };
    const rl = await safe(() => cf(`/zones/${zid}/rulesets`)); o.rulesets = rl.result ? rl.result.map(x => ({ phase: x.phase, kind: x.kind, name: x.name })) : { http: rl.http };
  }
  if (acc) {
    const sc = await safe(() => cf(`/accounts/${acc}/workers/scripts`)); o.scripts = sc.result ? sc.result.map(x => ({ id: x.id, modified_on: x.modified_on, created_on: x.created_on, usage_model: x.usage_model, compatibility_date: x.compatibility_date, logpush: x.logpush, has_assets: x.has_assets, handlers: x.handlers, observability: x.observability })) : { http: sc.http, errors: sc.errors };
    if (Array.isArray(o.scripts)) for (const s of o.scripts) {
      const sch = await safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/schedules`)); s.schedules = sch.result ? (sch.result.schedules || []).map(x => x.cron) : { http: sch.http };
      const sub = await safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/subdomain`)); s.workers_dev = sub.result ? sub.result : { http: sub.http };
      const st = await safe(() => cf(`/accounts/${acc}/workers/scripts/${s.id}/settings`)); s.bindings = st.result && st.result.bindings ? st.result.bindings.map(b => b.type + ":" + b.name) : { http: st.http };
      s.observability_settings = st.result ? st.result.observability : null; s.placement = st.result ? st.result.placement : null; s.tail_consumers = st.result ? st.result.tail_consumers : null; s.limits = st.result ? st.result.limits : null;
    }
    const sd = await safe(() => cf(`/accounts/${acc}/workers/subdomain`)); o.workers_subdomain = sd.result ? { set: !!sd.result.subdomain } : { http: sd.http };
    const ast = await safe(() => cf(`/accounts/${acc}/workers/account-settings`)); o.account_settings = ast.result || { http: ast.http };
    const kv = await safe(() => cf(`/accounts/${acc}/storage/kv/namespaces?per_page=100`)); o.kv = kv.result ? kv.result.map(x => ({ id: x.id, title: x.title })) : { http: kv.http, errors: kv.errors };
    const pg = await safe(() => cf(`/accounts/${acc}/pages/projects`)); o.pages_projects = pg.result ? pg.result.map(x => ({ name: x.name, domains: x.domains })) : { http: pg.http };
    const d1 = await safe(() => cf(`/accounts/${acc}/d1/database`)); o.d1 = d1.result ? d1.result.map(x => x.name) : { http: d1.http };
    const r2 = await safe(() => cf(`/accounts/${acc}/r2/buckets`)); o.r2 = r2.result ? r2.result : { http: r2.http };
    const subs = await safe(() => cf(`/accounts/${acc}/subscriptions`)); o.subscriptions = subs.result ? subs.result.map(x => ({ product: x.rate_plan && x.rate_plan.id, state: x.state, price: x.price, frequency: x.frequency })) : { http: subs.http };
    // analytics: 30 days of Workers invocations per script and KV operations per namespace and action, per day
    const gql = async (query, variables) => { const x = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: T(45000) }); return x.json(); };
    const since = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10), until = new Date().toISOString().slice(0, 10);
    o.workers_daily = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:10000,filter:{date_geq:$s,date_leq:$u}){sum{requests errors subrequests} quantiles{cpuTimeP50 cpuTimeP99 wallTimeP99} dimensions{date scriptName status}}}}}`, { a: acc, s: since, u: until }); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].workersInvocationsAdaptive; });
    o.kv_daily = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){kvOperationsAdaptiveGroups(limit:10000,filter:{date_geq:$s,date_leq:$u}){sum{requests} dimensions{date namespaceId actionType}}}}}`, { a: acc, s: since, u: until }); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].kvOperationsAdaptiveGroups; });
    o.kv_storage = await safe(async () => { const j = await gql(`query($a:String!,$s:Date!,$u:Date!){viewer{accounts(filter:{accountTag:$a}){kvStorageAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$u}){max{keyCount byteCount} dimensions{date namespaceId}}}}}`, { a: acc, s: since, u: until }); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.accounts[0].kvStorageAdaptiveGroups; });
    o.email_routing_daily = await safe(async () => { if (!zid) return null; const j = await gql(`query($z:String!,$s:Date!,$u:Date!){viewer{zones(filter:{zoneTag:$z}){emailRoutingAdaptiveGroups(limit:1000,filter:{date_geq:$s,date_leq:$u}){count dimensions{date action status}}}}}`, { z: zid, s: since, u: until }); return j.errors ? { errors: j.errors.map(e => e.message).slice(0, 3) } : j.data.viewer.zones[0].emailRoutingAdaptiveGroups; });
  }
}
// GitHub tokens by name: validity, kind and expiry header (fine-grained and classic PATs send github-authentication-token-expiration)
for (const nm of ["GH_DISPATCH_TOKEN", "HISTORY_TOKEN", "PAGES_ADMIN_TOKEN"]) {
  const t = String(E[nm] || "").trim(); if (!t) { out.tokens[nm] = "not set"; continue; }
  out.tokens[nm] = await safe(async () => { const x = await fetch("https://api.github.com/rate_limit", { headers: { authorization: "Bearer " + t, accept: "application/vnd.github+json" }, signal: T() }); return { http: x.status, expiration: x.headers.get("github-authentication-token-expiration"), scopes: x.headers.get("x-oauth-scopes"), kind: t.startsWith("github_pat_") ? "fine-grained" : t.startsWith("ghp_") ? "classic" : "other", limit: x.headers.get("x-ratelimit-limit") }; });
}
// Telegram bot token: getMe only (sends nothing)
out.tokens.TELEGRAM_BOT_TOKEN = E.TELEGRAM_BOT_TOKEN ? await safe(async () => { const j = await (await fetch(`https://api.telegram.org/bot${E.TELEGRAM_BOT_TOKEN}/getMe`, { signal: T() })).json(); return { ok: j.ok, can_join_groups: j.result && j.result.can_join_groups, error: j.description }; }) : "not set";
// Meta tokens: validity and expiry (debug_token with the token itself)
for (const nm of ["META_PUBLISH_TOKEN", "IG_PUBLISH_TOKEN"]) {
  const t = String(E[nm] || "").trim(); if (!t) { out.tokens[nm] = "not set"; continue; }
  out.tokens[nm] = await safe(async () => { const j = await (await fetch(`https://graph.facebook.com/v21.0/debug_token?input_token=${encodeURIComponent(t)}&access_token=${encodeURIComponent(t)}`, { signal: T() })).json(); const d = j.data || {}; return { is_valid: d.is_valid, type: d.type, expires_at: d.expires_at, data_access_expires_at: d.data_access_expires_at, scopes: d.scopes, error: j.error && j.error.message }; });
}
// Brevo: account plan and credits (read only)
const bk = E.BREVO_API_KEY || E.BREVO_KEY;
out.brevo = bk ? await safe(async () => { const x = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": bk, accept: "application/json" }, signal: T() }); const j = await x.json(); return { http: x.status, plan: j.plan, relay_enabled: j.relay && j.relay.enabled, marketingAutomation: j.marketingAutomation && j.marketingAutomation.enabled }; }) : "not set";
out.brevo_senders = bk ? await safe(async () => { const j = await (await fetch("https://api.brevo.com/v3/senders", { headers: { "api-key": bk, accept: "application/json" }, signal: T() })).json(); return (j.senders || []).map(s => ({ domain: String(s.email || "").split("@")[1], active: s.active })); }) : null;
out.brevo_domains = bk ? await safe(async () => { const j = await (await fetch("https://api.brevo.com/v3/senders/domains", { headers: { "api-key": bk, accept: "application/json" }, signal: T() })).json(); return (j.domains || []).map(d => ({ domain: d.domain_name, authenticated: d.authenticated, verified: d.verified })); }) : null;
// Secret presence by name (true/false only)
for (const nm of ["TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID", "ANTHROPIC_API_KEY", "BREVO_KEY", "BREVO_API_KEY", "GA_SERVICE_ACCOUNT_JSON", "SHIP_SA_JSON", "CF_ACCOUNT_ID", "CF_API_TOKEN", "CLOUDFLARE_API_TOKEN", "PSI_API_KEY", "SERVICE_JSON_B64", "REVIEWS_SA_JSON", "PLAY_SERVICE_ACCOUNT_JSON", "PAGES_ADMIN_TOKEN", "META_PUBLISH_TOKEN", "IG_PUBLISH_TOKEN", "KEYSTORE_B64", "KEYSTORE_PASSWORD", "KEY_ALIAS", "HISTORY_TOKEN", "GOOGLE_SERVICES_JSON_B64", "GH_DISPATCH_TOKEN", "SLACK_WEBHOOK_URL", "SMTP_HOST", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_TO", "AI_GRANTS", "AI_CAP_USD", "GA_PROPERTY_ID"]) out.secrets[nm] = !!String(E[nm] || "").trim();
for (const nm of ["GA_SERVICE_ACCOUNT_JSON", "SHIP_SA_JSON", "REVIEWS_SA_JSON", "PLAY_SERVICE_ACCOUNT_JSON"]) { try { const j = JSON.parse(E[nm] || ""); out.secrets[nm + ":sa"] = { type: j.type, project_set: !!j.project_id, key_id_prefix: String(j.private_key_id || "").slice(0, 6) }; } catch { if (E[nm]) out.secrets[nm + ":sa"] = "not JSON"; } }
// encrypt
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
console.log("checks done:", Object.keys(out.dns).length, "dns names,", Object.keys(out.tls).length, "tls hosts,", Object.keys(out.tokens).length, "token reads");
console.log("ENC " + JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }));
