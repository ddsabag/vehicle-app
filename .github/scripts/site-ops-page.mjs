// Ops' check of the emergency page (ceo/emergency on the project share) against the real world, read-only: do the addresses it sends to exist, and does the
// site stand at GitHub's own four addresses without Cloudflare. Run: inspect.yml with ref=ops/probe-site and script=site-ops-page.mjs.
import https from "node:https";
import tls from "node:tls";
let good = 0, bad = 0; const ok = (c, m) => { c ? good++ : bad++; console.log((c ? "  ok     " : "  BAD    ") + m); };
console.log("\n== the addresses on the page");
for (const [u, want] of [["https://google.com/android/find", /google\.com\/(android\/find|v3\/signin|ServiceLogin)|accounts\.google\.com/], ["https://g.co/recover", /accounts\.google\.com/], ["https://github.com/password_reset", /github\.com\/password_reset/], ["https://claude.ai", /claude\.ai/], ["https://facebook.com/login/identify", /facebook\.com\/(login\/identify|recover|login)/]]) {
  try { const r = await fetch(u, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36", "accept-language": "he,en;q=0.8" }, signal: AbortSignal.timeout(20000) }); const to = new URL(r.url);
    ok(r.status !== 404 && r.status !== 410 && want.test(to.host + to.pathname), `${u} leads to ${to.host}${to.pathname} (${r.status})`); } catch (e) { ok(false, `${u}: ${e.cause?.code || e.message}`); } }
console.log("\n== the site at GitHub's own addresses, as if Cloudflare were not there");
for (const ip of ["185.199.108.153", "185.199.109.153", "185.199.110.153", "185.199.111.153"]) {
  const r = await new Promise(done => { const q = https.request({ host: ip, servername: "luchit.app", path: "/build.txt", headers: { host: "luchit.app", "user-agent": "luchit-ops-check" }, timeout: 20000, rejectUnauthorized: false }, a => { const c = a.socket.getPeerCertificate(), auth = a.socket.authorized, why = a.socket.authorizationError, b = []; a.on("data", x => b.push(x)); a.on("end", () => done({ s: a.statusCode, b: Buffer.concat(b).toString().trim(), auth, why, to: c.valid_to, names: c.subjectaltname })); }); q.on("error", e => done({ s: 0, why: e.code })); q.end(); });
  ok(r.s === 200 && /^[0-9a-f]{40}$/.test(r.b), `${ip} serves it, commit ${String(r.b).slice(0, 9)}`); ok(r.auth === true, `${ip}: a browser would trust it: ${r.auth ? "until " + new Date(r.to).toISOString().slice(0, 10) : r.why}`); }
{ const r = await fetch("https://luchit.app/build.txt?x=" + Date.now(), { headers: { "user-agent": "luchit-ops-check" } }); ok(!!r.headers.get("x-github-request-id"), "behind Cloudflare the answer comes from GitHub (it carries GitHub's own request number)"); ok(r.headers.get("server") === "cloudflare", "and it passes through Cloudflare"); }
console.log("\n== who holds the domain");
{ const r = await fetch("https://pubapi.registry.google/rdap/domain/luchit.app", { signal: AbortSignal.timeout(20000) }).then(r => r.json(), () => null); const e = r?.events?.find(x => x.eventAction === "expiration")?.eventDate, reg = r?.entities?.find(x => x.roles?.includes("registrar")); const name = JSON.stringify(reg?.vcardArray || "").match(/"fn",\{\},"text","([^"]+)"/)?.[1];
  ok(/godaddy/i.test(name || ""), `the registrar: ${name || "no answer"}`); ok(!!e && Date.parse(e) > Date.now() + 90 * 864e5, `the domain is paid until ${String(e).slice(0, 10)}`); ok((r?.status || []).some(s => /transfer prohibited/i.test(s)), `nobody can move it to another registrar: ${(r?.status || []).join(", ")}`); }
console.log(`\n${good} ok, ${bad} bad`);
