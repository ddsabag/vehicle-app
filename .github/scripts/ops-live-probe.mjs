// One-off, read-only look at the public side of luchit.app (ops, the full check of 24.12.2026): DNS and mail records, TLS, certificates at the
// edge and at GitHub Pages, redirects, headers, status and time of the main addresses. GET only; nothing is sent, no plate, no secret.
import tls from "node:tls";
import fs from "node:fs";
const D = "luchit.app", out = {};
const T = 15000, UA = { "user-agent": "luchit-smoke/1.0" };
const DOH = [["cloudflare", n => `https://cloudflare-dns.com/dns-query?name=${n[1]}&type=${n[0]}&do=1`], ["google", n => `https://dns.google/resolve?name=${n[1]}&type=${n[0]}&do=1`]];
async function dns(type, name) {
  const r = {};
  for (const [who, url] of DOH) try {
    const j = await (await fetch(url([type, name]), { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(T) })).json();
    r[who] = { status: j.Status, ad: j.AD, answer: (j.Answer || []).filter(a => a.type !== 46).map(a => String(a.data).slice(0, 220)) };
  } catch (e) { r[who] = String(e.message).slice(0, 80); }
  return r;
}
console.log("== DNS");
for (const [t, n] of [["NS", D], ["A", D], ["AAAA", D], ["CNAME", "www." + D], ["MX", D], ["TXT", D], ["TXT", "_dmarc." + D], ["DS", D], ["DNSKEY", D], ["CAA", D],
  ["CNAME", "brevo1._domainkey." + D], ["CNAME", "brevo2._domainkey." + D], ["TXT", "mail._domainkey." + D], ["TXT", "cf2024-1._domainkey." + D], ["TXT", "_mta-sts." + D], ["TXT", "_smtp._tls." + D], ["TXT", "_github-pages-challenge-ddsabag." + D], ["TXT", "default._bimi." + D]]) {
  const r = await dns(t, n);
  console.log(t, n, "|", Object.entries(r).map(([k, v]) => `${k}: ${typeof v === "string" ? v : `status ${v.status} ad ${v.ad} ${JSON.stringify(v.answer)}`}`).join(" | "));
}
const cert = (host, ip, opt = {}) => new Promise(res => {
  const s = tls.connect({ host: ip || host, port: 443, servername: host, rejectUnauthorized: false, ...opt }, () => {
    const c = s.getPeerCertificate(); s.end();
    res(`${s.getProtocol()} ${s.getCipher().name} | ${c.subject?.CN} | SAN ${String(c.subjectaltname).slice(0, 120)} | issuer ${c.issuer?.O} ${c.issuer?.CN} | from ${c.valid_from} to ${c.valid_to} (${Math.floor((new Date(c.valid_to) - Date.now()) / 864e5)} days) | trusted ${s.authorized}`);
  });
  s.on("error", e => res("error " + (e.code || e.message)));
  s.setTimeout(T, () => { s.destroy(); res("timeout"); });
});
console.log("== TLS at the edge");
for (const v of ["TLSv1", "TLSv1.1", "TLSv1.2", "TLSv1.3"]) console.log(v, await cert(D, null, { minVersion: v, maxVersion: v, ...(v < "TLSv1.2" ? { ciphers: "DEFAULT@SECLEVEL=0" } : {}) }));
console.log("www", await cert("www." + D));
console.log("== the certificate GitHub Pages itself holds for the domain (what Cloudflare meets behind)");
for (const ip of ["185.199.108.153", "185.199.111.153"]) for (const h of [D, "www." + D]) console.log(ip, h, await cert(h, ip));
console.log("== addresses");
const H = ["strict-transport-security", "content-security-policy", "content-security-policy-report-only", "x-frame-options", "x-content-type-options", "referrer-policy", "permissions-policy",
  "cache-control", "cf-cache-status", "content-type", "location", "server", "x-robots-tag", "access-control-allow-origin", "set-cookie"];
async function hit(url, opt = {}) {
  const t0 = performance.now();
  try {
    const r = await fetch(url, { redirect: "manual", headers: { ...UA, "accept-encoding": "br, gzip" }, signal: AbortSignal.timeout(T), ...opt }), ttfb = Math.round(performance.now() - t0);
    const b = opt.method === "HEAD" ? "" : await r.text();
    return { s: r.status, ttfb, all: Math.round(performance.now() - t0), kb: Math.round(b.length / 1024), h: Object.fromEntries(H.map(k => [k, r.headers.get(k)]).filter(x => x[1]).map(([k, v]) => [k, k === "set-cookie" ? v.replace(/=[^;]*/, "=…") : v.slice(0, 260)])), b };
  } catch (e) { return { s: "error " + (e.cause?.code || e.name), ttfb: 0 }; }
}
const P = ["http://luchit.app/", "http://www.luchit.app/", "https://www.luchit.app/", "/", "/check/", "/business/", "/magazine/", "/model/", "/guide/", "/accessibility/", "/privacy.html", "/live", "/robots.txt", "/sitemap.xml",
  "/llms.txt", "/manifest.json", "/sw.js", "/.well-known/security.txt", "/.well-known/assetlinks.json", "/no-such-page-2412", "/api/confirm?e=x&x=1&t=x", "/api/no-such", "/api/subscribe", "/go/ig", "/live/api/no-such", "/index.html", "/worker/README.md", "/README.md", "/analytics/config.json", "/.github/workflows/inspect.yml", "/ui-contract.json"];
for (const p of P) {
  const r = await hit(p.startsWith("http") ? p : "https://" + D + p);
  out[p] = r;
  console.log(p, "|", r.s, `ttfb ${r.ttfb} ms, all ${r.all} ms, ${r.kb} KB |`, JSON.stringify(r.h));
}
console.log("security.txt:", String(out["/.well-known/security.txt"].b).replace(/\n/g, " / ").slice(0, 400));
console.log("robots.txt:", String(out["/robots.txt"].b).replace(/\n/g, " / ").slice(0, 700));
console.log("== the home page five times (ms to first byte)");
const times = []; for (let i = 0; i < 5; i++) times.push((await hit(`https://${D}/?u=${Date.now()}`)).ttfb);
console.log(times.join(", "));
console.log("== done");
fs.mkdirSync("out", { recursive: true });
