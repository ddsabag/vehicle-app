// Ops' live check, read-only, about 90 small requests in all. Run: inspect.yml with ref=ops/probe-site and script=site-ops-check.mjs; `queries` = the dashboard
// Worker's own address (without it those lines are skipped). The log is public, so it prints statuses and nothing of the content.
// "later" = a line that turns to ok with the new version (release day: /mnt/project-files/vehicle-app/ops/release-day.md, step 3).
import tls from "node:tls";
import https from "node:https";
import http from "node:http";
import fs from "node:fs";
import { createHash, generateKeyPairSync, createSign, createHmac } from "node:crypto";
const H = "luchit.app", UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 luchit-ops-check";
let good = 0, bad = 0, later = 0;
const ok = (c, m, soon) => { if (c) { good++; console.log("  ok     " + m); } else if (soon) { later++; console.log("  later  " + m); } else { bad++; console.log("  BAD    " + m); } return !!c; };
const head = t => console.log("\n== " + t);
const raw = (path, { host = H, method = "GET", headers = {}, plain = false } = {}) => new Promise(done => {   // the exact path, no redirect followed, nothing normalised
  const q = (plain ? http : https).request({ host, path, method, headers: { "user-agent": UA, ...headers }, timeout: 20000 }, r => { const b = []; r.on("data", c => b.push(c)); r.on("end", () => done({ status: r.statusCode, h: r.headers, body: Buffer.concat(b) })); });
  q.on("error", e => done({ status: 0, h: {}, body: Buffer.alloc(0), err: e.code || e.message })); q.on("timeout", () => q.destroy(new Error("timeout"))); q.end(); });

head("DNS, two resolvers");
const doh = async (name, type) => { const all = [];
  for (const u of [`https://cloudflare-dns.com/dns-query?name=${name}&type=${type}&do=1`, `https://dns.google/resolve?name=${name}&type=${type}&do=1`]) {
    try { const j = await (await fetch(u, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(15000) })).json(); all.push({ ad: j.AD === true, a: (j.Answer || []).filter(x => x.type !== 46).map(x => String(x.data).replace(/^"|"$/g, "").replace(/" "/g, "").replace(/\.$/, "")) }); } catch (e) { all.push({ ad: false, a: [], err: String(e.name) }); } }
  return all; };
const both = async (name, type, want, m) => { const r = await doh(name, type); ok(r.every(x => want(x.a, x)), m + (r.every(x => want(x.a, x)) ? "" : " (answers: " + r.map(x => x.err || x.a.length).join(", ") + ")")); return r; };
await both(H, "MX", a => a.length === 3 && [1, 2, 3].every(i => a.some(x => x.endsWith(`route${i}.mx.cloudflare.net`))), "MX: the three servers of Email Routing, nothing else");
await both(H, "TXT", a => a.filter(x => x.startsWith("v=spf1")).join() === "v=spf1 include:_spf.mx.cloudflare.net include:spf.brevo.com ~all", "SPF: one record, Cloudflare and Brevo");
await both(H, "TXT", a => a.some(x => x.startsWith("brevo-code:7f12d9a8")) && a.some(x => x.startsWith("google-site-verification=8HK7Bw")), "TXT: Brevo's and Google's proofs");
await both("_dmarc." + H, "TXT", a => a.length === 1 && /^v=DMARC1; ?p=quarantine;/.test(a[0]) && /adkim=r/.test(a[0]) && /aspf=r/.test(a[0]), "DMARC: quarantine, both relaxed");
for (const i of [1, 2]) { await both(`brevo${i}._domainkey.${H}`, "CNAME", a => a.join() === `b${i}.luchit-app.dkim.brevo.com`, `DKIM of Brevo, name ${i}`); await both(`b${i}.luchit-app.dkim.brevo.com`, "TXT", a => a.some(x => /p=[A-Za-z0-9+/]{100}/.test(x)), `DKIM of Brevo, key ${i} stands behind it`); }
await both(`cf2024-1._domainkey.${H}`, "TXT", a => a.some(x => /v=DKIM1/.test(x) && /p=/.test(x)), "DKIM of Email Routing");
await both(H, "CAA", a => a.length > 0 && a.some(x => /letsencrypt\.org|6c657473656e63727970742e6f7267/i.test(x.replace(/\s/g, ""))), "CAA: Let's Encrypt may issue");
await both(H, "DS", a => a.some(x => x.toUpperCase().replace(/\s+/g, " ").startsWith("2371 13 2 ACABE02FDC127448")), "DS at the registry: the one on the emergency page");
await both(H, "A", (a, x) => a.length > 0 && x.ad, "DNSSEC: both resolvers check the signature and accept it");
await both(H, "NS", a => a.length === 2 && a.every(x => x.endsWith(".ns.cloudflare.com")), "name servers: Cloudflare's two");
{ let n = 0; const seen = new Set(), walk = async d => { if (seen.has(d) || n > 20) return; seen.add(d); const [r] = await doh(d, "TXT"); for (const t of (r.a.find(x => x.startsWith("v=spf1")) || "").split(" ")) { const m = /^[~?+-]?(include|redirect|a|mx|exists|ptr)([:=](.+))?$/.exec(t); if (!m) continue; n++; if (m[1] === "include" || m[1] === "redirect") await walk(m[3]); } }; await walk(H); ok(n <= 10, `SPF: ${n} lookups of the 10 allowed`); }

head("encryption");
const shake = (v, host = H) => new Promise(done => { const s = tls.connect({ host, port: 443, servername: host, minVersion: v, maxVersion: v, ciphers: "DEFAULT@SECLEVEL=0", timeout: 15000 }, () => { const c = s.getPeerCertificate(); done({ ok: true, auth: s.authorized, c }); s.destroy(); }); s.on("error", e => done({ ok: false, e: e.code || e.message })); s.on("timeout", () => { done({ ok: false, e: "timeout" }); s.destroy(); }); });
for (const v of ["TLSv1", "TLSv1.1"]) { const r = await shake(v); ok(!r.ok, `${v} is refused` + (r.ok ? "" : ` (${r.e})`)); }
for (const v of ["TLSv1.2", "TLSv1.3"]) { const r = await shake(v); ok(r.ok && r.auth, `${v} works, with a certificate that a browser trusts`); if (v === "TLSv1.3" && r.ok) { const d = Math.floor((Date.parse(r.c.valid_to) - Date.now()) / 864e5); ok(d > 14, `the visitors' certificate: ${d} days left, until ${new Date(r.c.valid_to).toISOString().slice(0, 10)}, by ${r.c.issuer.O}`); ok(/DNS:luchit\.app/.test(r.c.subjectaltname) && /DNS:\*\.luchit\.app/.test(r.c.subjectaltname), "it covers luchit.app and www"); } }

head("the way in");
const nonce = "ops" + Date.now();
{ let r = await raw("/?x=" + nonce, { plain: true }); ok([301, 308].includes(r.status) && r.h.location === `https://${H}/?x=${nonce}`, `http goes to https, with its address (${r.status})`);
  r = await raw("/magazine/?x=" + nonce, { plain: true, host: "www." + H }); ok([301, 308].includes(r.status) && /^https:\/\/(www\.)?luchit\.app\/magazine\//.test(r.h.location || ""), `http://www goes to https (${r.status})`);
  r = await raw("/magazine/?x=" + nonce, { host: "www." + H }); ok([301, 308].includes(r.status) && (r.h.location || "").startsWith(`https://${H}/magazine/`), `https://www goes to luchit.app, with its path (${r.status})`); }
const home = await raw("/?st=" + nonce); ok(home.status === 200 && /id="plate"/.test(home.body), "the home page answers with the plate box");
ok(+(/max-age=(\d+)/.exec(home.h["strict-transport-security"] || "") || [])[1] >= 15552000, "HSTS of half a year or more: " + (home.h["strict-transport-security"] || "none"));
ok(home.h["x-content-type-options"] === "nosniff", "nosniff"); ok(!!home.h["referrer-policy"], "referrer-policy: " + (home.h["referrer-policy"] || "none")); ok(!!home.h["permissions-policy"], "permissions-policy is set");
ok(!home.h["x-powered-by"], "no x-powered-by"); ok(!home.h["set-cookie"], "the home page sets no cookie");
const csp = r => r.h["content-security-policy"] || r.h["content-security-policy-report-only"] || "";
ok(/frame-ancestors 'self'/.test(csp(home)) && /worker-src 'self' blob:/.test(csp(home)), "the page's security policy lets the readers of a photo and a document run", true);
{ const e = await raw("/embed/box/?st=" + nonce); ok(e.status === 200 && !e.h["x-frame-options"], "the partners' box answers and nothing forbids a frame today"); ok(!/frame-ancestors/.test(csp(e)), "the policy would not close the partners' box on the day it is enforced", true); }
{ const r = await raw("/no-such-page-" + nonce); ok(r.status === 404 && /לוחית/.test(r.body), "a page that does not exist: 404, our own page"); }
{ const r = await raw("/.well-known/security.txt"); const e = /^Expires:\s*(\S+)/mi.exec(r.body.toString()); ok(r.status === 200 && e && Date.parse(e[1]) > Date.now() && /support@luchit\.app/.test(r.body), "security.txt is valid until " + (e ? e[1].slice(0, 10) : "?")); }

head("files that are not for visitors");
for (const p of ["/.github/workflows/web-deploy.yml", "/.github/scripts/alert.mjs", "/worker/api/worker.js", "/worker/live/worker.js", "/android/app/build.gradle", "/analytics/alert.py", "/README.md", "/ui-contract.json", "/.git/config", "/.git/HEAD", "/.env", "/wrangler.toml", "/package.json", "/service.json", "/calendar.json", "/seo-key/private.pem", "/capsules/ops.md"]) { const r = await raw(p); ok(r.status === 404, `${p} ${r.status}`); }
for (const p of ["/selftest", "/docs/magazine-writing-rules.md", "/email/build.py"]) { const r = await raw(p); ok(r.status === 404, `${p} ${r.status} (nothing private in it)`, true); }

head("/live without a sign-in, and with a forged one");
const enc = o => Buffer.from(typeof o === "string" ? o : JSON.stringify(o)).toString("base64url");
{ const first = await raw("/live"), to = first.headers || first.h, url = String(to.location || ""), team = (/^https:\/\/([a-z0-9.-]+\.cloudflareaccess\.com)\//.exec(url) || [])[1], aud = (/[?&]kid=([0-9a-f]{64})/.exec(url) || [])[1];
  ok(first.status === 302 && !!team, "/live sends a visitor to the sign-in");
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 }), now = Math.floor(Date.now() / 1000), pay = { aud: [aud || "x"], email: "owner@example.com", exp: now + 3600, iat: now, nbf: now, iss: "https://" + team, type: "app", sub: "1" };
  const rs = (kid) => { const t = enc({ alg: "RS256", kid, typ: "JWT" }) + "." + enc(pay); return t + "." + createSign("RSA-SHA256").update(t).sign(privateKey).toString("base64url"); };
  const forged = { "no token": "", "a word": "x", "three dots": "..", "alg none": enc({ alg: "none", typ: "JWT" }) + "." + enc(pay) + ".", "HS256": (t => t + "." + createHmac("sha256", "secret").update(t).digest("base64url"))(enc({ alg: "HS256", typ: "JWT" }) + "." + enc(pay)), "RS256 of our own key": rs("abc"), "RS256 without a kid": rs(undefined) };
  try { const k = await (await fetch(`https://${team}/cdn-cgi/access/certs`, { signal: AbortSignal.timeout(15000) })).json(); forged["RS256 of our own key, with the real key's name"] = rs(k.keys[0].kid); } catch { console.log("  note   the sign-in service's key list did not answer"); }
  const shut = r => (r.status === 302 && /cloudflareaccess\.com/.test(r.h.location || "")) || [400, 401, 403, 404].includes(r.status);
  for (const [n, t] of Object.entries(forged)) { const r = await raw("/live", { headers: t ? { "cf-access-jwt-assertion": t, cookie: "CF_Authorization=" + t } : {} }); ok(shut(r) && r.body.length < 5000, `luchit.app/live, ${n}: ${r.status}`); }
  for (const p of ["/live/", "/live/range", "/live/anything", "/live?x=1", "/live%2Frange", "/LIVE", "/%6cive", "//live", "/./live", "/live/..;/live", "/live;x=1", "/x/../live"]) { const r = await raw(p); ok(shut(r) || (r.status === 200 && /id="plate"/.test(r.body)) || [301, 307, 308].includes(r.status) && !/live.*token/i.test(r.h.location || ""), `${p}: ${r.status}`); }
  const own = String(process.env.QUERIES || "").split(",").find(x => /^https:\/\/luchit-live\./.test(x.trim()));
  if (own) for (const [n, t] of Object.entries(forged)) for (const p of ["/live", "/live/range"]) { const r = await raw(p, { host: new URL(own.trim()).host, headers: t ? { "cf-access-jwt-assertion": t } : {} }); ok(r.status === 403 && r.body.length < 100, `the Worker's own address ${p}, ${n}: ${r.status}`); }
  else console.log("  note   the Worker's own address was not given: those lines are skipped"); }

head("forms: what an outsider can send (every line below is refused before anything is stored or mailed)");
{ const post = (p, b, h = {}, method = "POST") => fetch(`https://${H}${p}`, { method, redirect: "manual", headers: { "content-type": "application/json", "user-agent": UA, ...h }, body: method === "GET" ? undefined : typeof b === "string" ? b : JSON.stringify(b), signal: AbortSignal.timeout(20000) }).then(r => r.status, () => 0);
  for (const [p, n] of [["/api/subscribe", "the magazine's form"], ["/api/waitlist", "the business form"], ["/api/business-key", "the dealers' key form"]]) {
    let s = await post(p, { consent: true, email: "x" }, { origin: "https://evil.example" }); ok([403, 404].includes(s), `${n}: another site is refused (${s})`);
    s = await post(p, { consent: true, email: "x" }); ok([403, 404].includes(s), `${n}: a script that names no site is refused (${s})`);
    s = await post(p, "{", { origin: "https://" + H }); ok([400, 404].includes(s), `${n}: a broken request is refused (${s})`);
    s = await post(p, "consent=true", { origin: "https://" + H, "content-type": "application/x-www-form-urlencoded" }); ok([415, 404].includes(s), `${n}: another kind of request is refused (${s})`);
    s = await post(p, null, {}, "GET"); ok([404, 405].includes(s), `${n}: opening it as a page is refused (${s})`); }
  const soon = Date.now() + 36e5, sig = "A".repeat(43);
  for (const [p, n, want] of [[`/api/confirm?e=someone%40example.com&x=${soon}&t=${sig}`, "a forged confirmation link", /subscribed=expired/], [`/api/confirm?e=someone%40example.com&x=${soon}&t=`, "a confirmation link without a signature", /subscribed=expired/], [`/api/confirm-b2b?e=someone%40example.com&x=${soon}&t=${sig}`, "a forged business link", /updates=expired/]]) { const r = await raw(p); ok(r.status === 302 && want.test(r.h.location || ""), `${n} adds nobody (${r.status})`); }
  const s = await post("/api/e", { n: "x", p: {} }, { origin: "https://evil.example" }); ok(s === 204, `the counter answers another site with nothing (${s})`); }

head("a car's address stays out of search engines");
{ const r = await raw("/?plate=76-543-21&st=" + nonce); ok(/noindex/.test(r.h["x-robots-tag"] || ""), "an address with ?plate= says noindex", true); ok(!/noindex/.test(home.h["x-robots-tag"] || ""), "the home page does not"); }
head("with the new version");
{ const r = await raw("/api/health"); ok(r.status === 200, "/api/health " + r.status, true); const s = await raw("/specs/meta.json"); ok(s.status === 200 && !s.h["x-luchit-version"], `/specs/meta.json ${s.status}, without the Worker`, true); const f = await raw("/favicon.ico"); ok(f.status === 200 && !f.h["x-luchit-version"], `/favicon.ico ${f.status}, without the Worker`, true);
  const g = await raw("/go/fb/index.html"); ok(g.status === 200, `the go/ pages stand on their own, for a day when the free requests ended: ${g.status}`, true); }

head("the site against a build of its own, made elsewhere from a clean copy");
{ const m = JSON.parse(fs.readFileSync(new URL("./site-ops-files.json", import.meta.url), "utf8")), b = (await raw("/build.txt?st=" + nonce)).body.toString().trim();
  console.log(`  the site says it is commit ${b.slice(0, 9)}, the build is of ${m.commit.slice(0, 9)}`); let same = 0; const diff = [];
  for (const [p, sum] of Object.entries(m.files)) { const r = await raw("/" + p.split("/").map(encodeURIComponent).join("/").replace(/(^|\/)index\.html$/, "$1") + "?st=" + nonce, { headers: { "accept-encoding": "identity" } }); if (r.status === 200 && createHash("sha256").update(r.body).digest("hex") === sum) same++; else diff.push(`${p} (${r.status}, ${r.body.length} bytes)`); }
  ok(b === m.commit ? !diff.length : true, `${same} of ${Object.keys(m.files).length} files are the same, byte for byte` + (diff.length ? "; not the same: " + diff.join(", ") : "")); }
console.log(`\n${good} ok, ${bad} bad, ${later} wait for the new version`);
process.exit(0);
