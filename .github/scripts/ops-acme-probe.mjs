// 24.12.2026 one-off, READ ONLY (ops part of the full check): what a certificate authority would see on the ACME path of luchit.app,
// through Cloudflare and straight at GitHub Pages, and which cache headers the site's main files carry. GET requests only.
import http from "node:http"; import https from "node:https";
const get = (o) => new Promise(res => { const m = o.tls ? https : http; const r = m.request({ host: o.ip || o.host, port: o.tls ? 443 : 80, path: o.path, method: "GET", servername: o.host, rejectUnauthorized: false, timeout: 15000, headers: { host: o.host, "user-agent": o.ua || "luchit-check", accept: "*/*" } }, x => { let b = ""; x.on("data", d => { if (b.length < 4000) b += d; }); x.on("end", () => res({ s: x.statusCode, h: x.headers, b })); }); r.on("error", e => res({ s: 0, h: {}, b: String(e.message) })); r.on("timeout", () => { r.destroy(); res({ s: 0, h: {}, b: "timeout" }); }); r.end(); });
const show = (n, r) => console.log(n.padEnd(66), r.s, JSON.stringify({ loc: r.h.location, server: r.h.server, ct: r.h["content-type"], cc: r.h["cache-control"], cf: r.h["cf-cache-status"], len: r.b.length, start: r.b.replace(/\s+/g, " ").slice(0, 90) }));
const P = "/.well-known/acme-challenge/luchit-test-0000", N = "/no-such-page-0000";
for (const host of ["luchit.app", "www.luchit.app"]) for (const path of [P, N]) for (const tls of [false, true]) {
  show(`cloudflare ${tls ? "https" : "http "} ${host}${path}`, await get({ host, path, tls }));
  show(`github     ${tls ? "https" : "http "} ${host}${path}`, await get({ host, ip: "185.199.108.153", path, tls }));
}
show("cloudflare http  luchit.app ACME path, as Let's Encrypt", await get({ host: "luchit.app", path: P, tls: false, ua: "Mozilla/5.0 (compatible; Let's Encrypt validation server; +https://www.letsencrypt.org)" }));
for (const p of ["/", "/sw.js", "/models.json", "/market.json", "/settlements.json", "/lib/", "/manifest.json", "/sitemap.xml", "/robots.txt", "/llms.txt", "/model/", "/magazine/", "/.well-known/assetlinks.json", "/.well-known/security.txt", "/icon-192.png", "/og.png"]) show("cache " + p, await get({ host: "luchit.app", path: p, tls: true }));
