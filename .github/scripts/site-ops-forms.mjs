// Ops' live check of the forms, read-only: every request here is one that must be refused. Run: inspect.yml with ref=ops/probe-site and script=site-ops-forms.mjs.
// The zone lets five requests to /api/ through in ten seconds and answers 429 to the next: `calm` keeps under it, and the last lines go over it on purpose.
import https from "node:https";
import http from "node:http";
const H = "luchit.app", UA = "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36 luchit-ops-check";
let good = 0, bad = 0, later = 0;
const ok = (c, m, soon) => { if (c) { good++; console.log("  ok     " + m); } else if (soon) { later++; console.log("  later  " + m); } else { bad++; console.log("  BAD    " + m); } return !!c; };
const head = t => console.log("\n== " + t);
const raw = (path, { host = H, method = "GET", headers = {}, plain = false } = {}) => new Promise(done => {   // the exact path, no redirect followed, nothing normalised
  const q = (plain ? http : https).request({ host, path, method, headers: { "user-agent": UA, ...headers }, timeout: 20000 }, r => { const b = []; r.on("data", c => b.push(c)); r.on("end", () => done({ status: r.statusCode, h: r.headers, body: Buffer.concat(b) })); });
  q.on("error", e => done({ status: 0, h: {}, body: Buffer.alloc(0), err: e.code || e.message })); q.on("timeout", () => q.destroy(new Error("timeout"))); q.end(); });

const calm = () => new Promise(r => setTimeout(r, 3500));

head("forms: what an outsider can send (every line below is refused before anything is stored or mailed)");
{ const post = async (p, b, h = {}, method = "POST") => (await calm(), fetch(`https://${H}${p}`, { method, redirect: "manual", headers: { "content-type": "application/json", "user-agent": UA, ...h }, body: method === "GET" ? undefined : typeof b === "string" ? b : JSON.stringify(b), signal: AbortSignal.timeout(20000) }).then(r => r.status, () => 0));
  for (const [p, n] of [["/api/subscribe", "the magazine's form"], ["/api/waitlist", "the business form"], ["/api/business-key", "the dealers' key form"]]) {
    let s = await post(p, { consent: true, email: "x" }, { origin: "https://evil.example" }); ok([403, 404].includes(s), `${n}: another site is refused (${s})`);
    s = await post(p, { consent: true, email: "x" }); ok([403, 404].includes(s), `${n}: a script that names no site is refused (${s})`);
    s = await post(p, "{", { origin: "https://" + H }); ok([400, 404].includes(s), `${n}: a broken request is refused (${s})`);
    s = await post(p, "consent=true", { origin: "https://" + H, "content-type": "application/x-www-form-urlencoded" }); ok([415, 404].includes(s), `${n}: another kind of request is refused (${s})`);
    s = await post(p, null, {}, "GET"); ok([404, 405].includes(s), `${n}: opening it as a page is refused (${s})`); }
  const soon = Date.now() + 36e5, sig = "A".repeat(43);
  for (const [p, n, want] of [[`/api/confirm?e=someone%40example.com&x=${soon}&t=${sig}`, "a forged confirmation link", /subscribed=expired/], [`/api/confirm?e=someone%40example.com&x=${soon}&t=`, "a confirmation link without a signature", /subscribed=expired/], [`/api/confirm-b2b?e=someone%40example.com&x=${soon}&t=${sig}`, "a forged business link", /updates=expired/]]) { await calm(); const r = await raw(p); ok(r.status === 302 && want.test(r.h.location || ""), `${n} adds nobody (${r.status})`); }
  const s = await post("/api/e", { n: "x", p: {} }, { origin: "https://evil.example" }); ok(s === 204, `the counter answers another site with nothing (${s})`); }

head("the brake on a script that sends many");
{ await new Promise(r => setTimeout(r, 12000)); const got = []; for (let i = 0; i < 9; i++) got.push((await raw("/api/confirm?e=x&x=1&t=x")).status); const at = got.indexOf(429); ok(at > 0 && got.slice(at).every(x => x === 429), `of nine requests in a row the first ${at} pass, and from there on all are refused: ${got.join(" ")}`);
  await new Promise(r => setTimeout(r, 15000)); const r = await raw("/api/confirm?e=x&x=1&t=x"); ok(r.status === 302, `after 15 seconds the way is open again (${r.status})`); }
console.log(`\n${good} ok, ${bad} bad`);
