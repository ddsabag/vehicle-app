// 5.12.2026 weekend audit, W3 part 2 (read only, public data, no secrets): the domain's registration and renewal dates from the .app
// registry's RDAP, and the certificates issued for luchit.app from Certificate Transparency (Cert Spotter, then crt.sh). GET requests only,
// at a normal pace. The result is encrypted with .github/seo-data.pub.pem and printed base64-wrapped (no braces for log masking to eat).
import fs from "node:fs";
import crypto from "node:crypto";
const T = () => AbortSignal.timeout(20000), out = { at: new Date().toISOString() };
const safe = async f => { try { return await f(); } catch (e) { return { error: String(e.message || e).slice(0, 200) }; } };
const getJson = async (u, h = {}) => { const r = await fetch(u, { headers: { accept: "application/json, application/rdap+json", "user-agent": "luchit-ops-audit", ...h }, signal: T() }); const t = await r.text(); try { return { http: r.status, json: JSON.parse(t) }; } catch { return { http: r.status, text: t.slice(0, 300) }; } };
const rdapOf = j => j && { handle: j.handle, status: j.status, events: (j.events || []).map(e => ({ action: e.eventAction, date: e.eventDate })),
  registrar: (j.entities || []).filter(e => (e.roles || []).includes("registrar")).map(e => ({ name: ((e.vcardArray || [])[1] || []).find(v => v[0] === "fn")?.[3], iana: (e.publicIds || []).map(p => p.identifier).join(",") })),
  nameservers: (j.nameservers || []).map(n => n.ldhName), secureDNS: j.secureDNS };
out.rdap_registry = await safe(async () => { const r = await getJson("https://pubapi.registry.google/rdap/domain/luchit.app"); return { http: r.http, ...(r.json ? rdapOf(r.json) : { text: r.text }) }; });
out.rdap_org = await safe(async () => { const r = await getJson("https://rdap.org/domain/luchit.app"); return { http: r.http, ...(r.json ? rdapOf(r.json) : { text: r.text }) }; });
out.ct_certspotter = await safe(async () => { const r = await getJson("https://api.certspotter.com/v1/issuances?domain=luchit.app&include_subdomains=true&expand=dns_names&expand=issuer"); return r.json ? (Array.isArray(r.json) ? r.json.map(c => ({ names: c.dns_names, issuer: c.issuer && (c.issuer.friendly_name || c.issuer.name), not_before: c.not_before, not_after: c.not_after, revoked: c.revoked })) : r.json) : { http: r.http, text: r.text }; });
out.ct_crtsh = await safe(async () => { const r = await getJson("https://crt.sh/?q=%25.luchit.app&output=json&exclude=expired"); return r.json ? r.json.slice(0, 200).map(c => ({ names: c.name_value, issuer: c.issuer_name, not_before: c.not_before, not_after: c.not_after })) : { http: r.http, text: (r.text || "").slice(0, 120) }; });
out.security_txt = await safe(async () => { const r = await fetch("https://luchit.app/.well-known/security.txt", { signal: T(), redirect: "manual" }); return { http: r.status, type: r.headers.get("content-type") }; });
out.hsts_preload = await safe(async () => (await getJson("https://hstspreload.org/api/v2/status?domain=luchit.app")).json);
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
console.log("parts:", Object.keys(out).join(" "));
console.log("ENC64 " + Buffer.from(JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") })).toString("base64"));
