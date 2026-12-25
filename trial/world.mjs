// A trial world for one process (node --import ./world.mjs script.mjs): the network answers as it really does (WORLD_BASE=real) or as a healthy day
// would (fake), except what the scenario plants. Telegram and the bots' stored state never leave this machine: messages go to outbox.jsonl, the
// state branch is a file. Nothing is ever written to the outside: a request that is not a read is answered here.
import fs from "node:fs";
import path from "node:path";
import tls from "node:tls";
const DIR = process.env.WORLD_DIR, P = JSON.parse(process.env.WORLD || "{}"), REAL = process.env.WORLD_BASE === "real", real = globalThis.fetch;
// the trial's days are ahead of the true ones, and Brevo refuses a date that has not come: a true request goes out with the true dates
const TRUE = Date, OFF = process.env.WORLD_NOW ? TRUE.parse(process.env.WORLD_NOW) - TRUE.now() : 0;
const days = s => String(s).replace(/\d{4}-\d\d-\d\d(T\d\d:\d\d:\d\d(\.\d+)?Z)?/g, d => { const x = new TRUE(TRUE.parse(d) - OFF).toISOString(); return d.length > 10 ? x : x.slice(0, 10); });
const out = (u, o = {}) => real(days(u), typeof o.body === "string" ? { ...o, body: days(o.body) } : o);
const f = n => path.join(DIR, n), note = (n, o) => fs.appendFileSync(f(n), JSON.stringify(o) + "\n");
if (process.env.WORLD_NOW) {
  const R = Date, off = R.parse(process.env.WORLD_NOW) - R.now();
  globalThis.Date = class Date extends R { constructor(...a) { if (a.length) super(...a); else super(R.now() + off); } static now() { return R.now() + off; } };
}
const J = (o, status = 200, headers = {}) => new Response(status === 204 ? null : JSON.stringify(o), { status, headers: { "content-type": "application/json", ...headers } });
const T = (t, status = 200, headers = {}) => new Response(t, { status, headers });
// ---- the state branch as files ----
const b64 = s => Buffer.from(s).toString("base64"), shaOf = s => { let h = 5381; for (const c of s) h = (h * 33 + c.charCodeAt(0)) >>> 0; return h.toString(16).padStart(40, "0"); };
function branchFile(m, name, body) {
  const p = f("branch-" + name);
  if (m === "GET") { if (!fs.existsSync(p)) return J({ message: "Not Found" }, 404); const t = fs.readFileSync(p, "utf8"); return J({ content: b64(t), sha: shaOf(t) }); }
  const cur = fs.existsSync(p) ? shaOf(fs.readFileSync(p, "utf8")) : undefined;
  if (cur && body.sha !== cur) return J({ message: "is at " + cur }, 409);
  fs.writeFileSync(p, Buffer.from(body.content, "base64").toString("utf8")); return J({ content: { sha: "x" } });
}
// ---- a healthy day, for WORLD_BASE=fake ----
const EDGE = () => JSON.parse(fs.readFileSync(path.join(process.env.WORLD_REPO, ".github/edge.json"), "utf8"));
async function healthy(u, m) {
  if (u.startsWith("https://luchit.app/api/confirm")) return T("", 302, { location: "https://luchit.app/magazine/?subscribed=expired" });
  if (u.startsWith("https://play.google.com/")) return T("<html>com.ddsabag.pratirechev</html>");
  if (u.includes("/client/v4/graphql")) return J({ data: { viewer: { accounts: [{ workersInvocationsAdaptive: [{ sum: { requests: 9000 } }], kvOperationsAdaptiveGroups: [{ dimensions: { date: "d", actionType: "write" }, sum: { requests: 300 } }] }] } } });
  if (u.includes("api.cloudflare.com/client/v4/zones")) { const E = EDGE(), p = u.split("/zones")[1];
    return J({ success: true, result: p.startsWith("?") ? [{ id: "z1", name: "luchit.app" }] : p.includes("/workers/routes") ? [...E.failOpen.map((s, i) => ({ id: "r" + i, pattern: "luchit.app/*", script: s, request_limit_fail_open: true })), ...E.noWorker.map((pattern, i) => ({ id: "n" + i, pattern }))]
      : { id: "s", value: E.settings[p.split("/settings/")[1]] } }); }
  if (u.includes("api.brevo.com/v3/smtp/statistics")) return J({ requests: 3 });
  if (u.endsWith("api.brevo.com/v3/account")) return J({ relay: { enabled: true } });
  if (u.includes("api.brevo.com/v3/contacts/lists/")) return J({ id: 1 });
  if (/api\.github\.com\/repos\/[^/]+\/[^/]+$/.test(u)) return J({ size: 391 * 1024 });
  if (u.endsWith("api.github.com/graphql")) return J({ data: { repository: { refs: { pageInfo: { hasNextPage: false }, nodes: [{ name: "main", target: { committedDate: "2026-12-24T00:00:00Z" } }] } } } });
  if (u.includes(".workers.dev/health") || u.includes("uptime")) return J({ ok: true, tick: new Date().toISOString(), clock: { on: true, ok: true } });
  return null;
}
const base = (u, m, o) => REAL ? out(u, o) : healthy(u, m);
// ---- what the scenario plants ----
async function planted(u, m, o) {
  if (u.startsWith("https://luchit.app/api/health")) {   // the sign-up Worker's own code, asked for real: only its key or its list is wrong
    if (P.mail === "down") return T("error code: 1101", 500);
    const { default: app } = await import(path.join(process.env.WORLD_REPO, "worker/api/worker.js"));
    globalThis.caches ??= { default: { match: async () => undefined, put: async () => {} } };
    const env = { BREVO_KEY: P.mail === "refused" ? "xkeysib-not-a-key" : process.env.WORLD_BREVO || "k", BREVO_LIST_ID: P.mail === "list" ? "99999999" : process.env.WORLD_LIST || "1", BREVO_B2B_LIST_ID: process.env.WORLD_LIST2 || "1" };
    return app.fetch(new Request(u), env, { waitUntil: p => p });
  }
  if (u.includes("api.brevo.com/v3")) {
    if (P.mail === "unreachable" && !u.includes("statistics")) throw new TypeError("fetch failed");
    if (P.mail === "off" && u.endsWith("/account")) return J({ relay: { enabled: false } });
    if (!REAL && P.mail === "refused" && o?.headers?.["api-key"] === "xkeysib-not-a-key") return J({ code: "unauthorized" }, 401);
    if (!REAL && P.mail === "list" && u.includes("/lists/99999999")) return J({ code: "document_not_found" }, 404);
  }
  if (u.startsWith("https://play.google.com/")) {
    if (P.store === "gone") return REAL ? real(u.replace("com.ddsabag.pratirechev", "com.ddsabag.pratirechev.trial"), o) : T("not found", 404);
    if (P.store === "busy") return T("Too Many Requests", 429);
  }
  // the answer itself is the true one (or a healthy day's), and only the planted figure in it is changed
  if ((P.cf || P.kv) && u.includes("/client/v4/graphql")) { const r = await base(u, m, o), j = await r.json(), a = j.data.viewer.accounts[0];
    if (P.cf) a.workersInvocationsAdaptive = [{ sum: { requests: P.cf } }];
    if (P.kv) a.kvOperationsAdaptiveGroups = [{ dimensions: { date: "d", actionType: "write" }, sum: { requests: P.kv } }];
    return J(j); }
  if (P.edge && u.includes("api.cloudflare.com/client/v4/zones")) { const r = await base(u, m, o), j = await r.json();   // the fail-open switch erased by a deploy | a setting changed in the dashboard | the "no Worker here" lines gone
    if (P.edge === "closed" && Array.isArray(j.result)) for (const x of j.result) if (x.script) x.request_limit_fail_open = false;
    if (P.edge === "bare" && Array.isArray(j.result) && u.includes("/workers/routes")) j.result = j.result.filter(x => x.script);
    if (P.edge === "flexible" && u.endsWith("/settings/ssl")) j.result.value = "flexible";
    return J(j); }
  if (P.brevo && u.includes("api.brevo.com/v3/smtp/statistics")) return J({ requests: P.brevo });
  if (P.confirm && u.startsWith("https://luchit.app/api/confirm")) return T("error code: 1027", 429);   // the day's free requests are over and the door is shut
  if (/api\.github\.com\/repos\/[^/]+\/[^/]+$/.test(u)) { if (P.repo) return J({ size: P.repo * 1024 }); if (P.repoRead) return J({ message: "Server Error" }, 502); }
  return null;
}
globalThis.fetch = async (url, o = {}) => {
  const u = String(url?.url ?? url), m = (o.method || url?.method || "GET").toUpperCase(), body = typeof o.body === "string" && o.body.startsWith("{") ? JSON.parse(o.body) : null;
  if (u.startsWith("https://api.telegram.org/")) {
    if (P.telegram === "down") return J({ ok: false }, 502);
    if (u.endsWith("/sendMessage")) note("outbox.jsonl", { at: new Date().toISOString(), silent: !!body.disable_notification, text: body.text });
    return J({ ok: true, result: {} });
  }
  const c = /api\.github\.com\/repos\/[^/]+\/[^/]+\/contents\/([\w.-]+)(\?ref=([\w-]+))?/.exec(u), br = c && (c[3] || body?.branch);
  if (c && ["alert-state", "flashes"].includes(br)) return branchFile(m, `${br}-${c[1]}`, body);
  if (u.includes("api.github.com") && u.includes("/git/ref")) return J({ object: { sha: "0" } });
  const readPost = u.includes("/client/v4/graphql") || u.endsWith("api.github.com/graphql");
  if (m !== "GET" && m !== "HEAD" && !readPost) { note("blocked.jsonl", { m, u: u.replace(/bot[^/]+/, "bot#"), body: body ? Object.keys(body) : null }); if (u.includes("api.brevo.com/v3/smtp/email")) note("mails.jsonl", { subject: body?.subject }); return J({ ok: true }, 201); }
  if (REAL && u.includes("uptime.example")) return healthy(u, m);
  return (await planted(u, m, o)) || (REAL ? out(u, o) : (await healthy(u, m)) || (() => { note("unknown.jsonl", { m, u }); throw new TypeError("fetch failed"); })());
};
if (!REAL) tls.connect = (o, cb) => { const s = { authorized: true, getPeerCertificate: () => ({ valid_to: new Date(Date.now() + 200 * 864e5).toUTCString() }), end() {}, destroy() {}, on() { return s; }, setTimeout() { return s; } }; setTimeout(cb, 1); return s; };
