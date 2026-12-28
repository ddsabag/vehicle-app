// The zone's Cloudflare settings that are kept by code: .github/edge.json says what they must be, this script compares and puts back.
// Why (full check of 24.12.2026): a Workers deploy writes a Worker's routes anew, and a route it writes shuts the whole site (error 1027)
// once the free 100,000 requests of the day are used up. "Fail open" was chosen by hand on 24.10 and a later deploy had dropped it. One
// first visit used 18 of those requests, so a few thousand new visitors in a day were enough. The encryption mode is here too: left on
// automatic, Cloudflare may start to check GitHub's own certificate, whose renewal fails (it ends on 9.1.2027), and refuse every visitor.
//   node .github/scripts/edge-settings.mjs                 compares only
//   node .github/scripts/edge-settings.mjs --apply=routes  puts the routes back (after every Workers deploy)
//   node .github/scripts/edge-settings.mjs --apply         the settings and the routes (by hand: Workers deploy with mode on)
//   node .github/scripts/edge-settings.mjs --selftest      offline
// env: CLOUDFLARE_API_TOKEN (zone settings and Worker routes). It never deletes a route it did not make in the same run, never touches a
// route that belongs to a Worker, and prints names of settings and patterns only. Exit 1: something still differs, or the site did not
// answer after the change (then the routes made here are taken off again).
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { cleanToken } from "./workers-deploy.mjs";
export const WANT = JSON.parse(fs.readFileSync(new URL("../edge.json", import.meta.url), "utf8"));
const API = "https://api.cloudflare.com/client/v4/zones", UA = "luchit-smoke/1.0";
const timed = (url, opt = {}) => fetch(url, { ...opt, signal: AbortSignal.timeout(20000) });

// the zone, asked with the key as it was pasted (the secret holds Cloudflare's whole test command); refused = the key, not the network
export async function openZone(pasted, ask = timed, name = WANT.zone) {
  const auth = { Authorization: "Bearer " + cleanToken(pasted).value };
  const call = async (method, path, body) => {
    const r = await ask(API + path, { method, headers: { ...auth, ...(body && { "content-type": "application/json" }) }, ...(body && { body: JSON.stringify(body) }) }), j = await r.json().catch(() => ({}));
    if (r.status >= 500) throw new Error("HTTP " + r.status);
    if (!j.success) throw Object.assign(new Error("HTTP " + r.status), { refused: true });
    return j.result; };
  const id = (await call("GET", "?name=" + name))[0]?.id;
  if (!id) throw Object.assign(new Error("HTTP 404"), { refused: true });
  return (method, path, body) => call(method, `/${id}${path}`, body);
}
export async function readEdge(zone, want = WANT) {
  const ids = Object.keys(want.settings), [routes, ...values] = await Promise.all([zone("GET", "/workers/routes"), ...ids.map(k => zone("GET", "/settings/" + k))]);
  return { routes, settings: Object.fromEntries(ids.map((k, i) => [k, values[i].value])) };
}

// what differs: { kind: "setting" | "open" | "bare" | "taken" }. taken = the pattern belongs to a Worker, so a person decides
export function plan(live, want = WANT) {
  const out = Object.entries(want.settings).filter(([k, v]) => live.settings[k] !== v).map(([k, v]) => ({ kind: "setting", id: k, to: v, say: `${k}: ${live.settings[k]}, must be ${v}` }));
  for (const r of live.routes) if (want.failOpen.includes(r.script) && r.request_limit_fail_open !== true) out.push({ kind: "open", id: r.id, pattern: r.pattern, script: r.script, say: `${r.pattern}: fail open is off` });
  for (const p of want.noWorker) { const r = live.routes.find(x => x.pattern === p);
    if (!r) out.push({ kind: "bare", pattern: p, say: `${p}: still goes through a Worker` });
    else if (r.script) out.push({ kind: "taken", pattern: p, say: `${p}: belongs to ${r.script}` }); }
  return out;
}
// makes the changes one by one; "made" fills with the routes created here, so that they can be taken off again
export async function apply(zone, changes, made, log = () => {}) {
  for (const c of changes) {
    if (c.kind === "setting") await zone("PATCH", "/settings/" + c.id, { value: c.to });
    else if (c.kind === "open") await zone("PUT", "/workers/routes/" + c.id, { pattern: c.pattern, script: c.script, request_limit_fail_open: true });
    else if (c.kind === "bare") made.push({ id: (await zone("POST", "/workers/routes", { pattern: c.pattern })).id, pattern: c.pattern });
    else continue;
    log("put back · " + c.say);
  }
}
// the site's own answer after a change: every address of "check", up to three tries. It waits first, since a new route takes a few seconds to spread
export async function siteBad(ask = timed, want = WANT, wait = 8000) {
  let bad = [];
  for (let i = 0; i < 3; i++) {
    await new Promise(r => setTimeout(r, wait));
    bad = (await Promise.all(want.check.map(async c => {
      try { const r = await ask(`https://${want.zone}${c.path}?st=${Date.now()}`, { redirect: "manual", headers: { "user-agent": UA } }); await r.body?.cancel();
        return r.status === c.status && (!c.type || String(r.headers.get("content-type")).includes(c.type)) ? "" : `${c.path}: ${r.status} ${r.headers.get("content-type") || ""}`; } catch (e) { return `${c.path}: ${e.name}`; }
    }))).filter(Boolean);
    if (!bad.length) return [];
  }
  return bad;
}
export async function run(mode, { pasted, ask = timed, log = console.log, want = WANT, wait } = {}) {
  const zone = await openZone(pasted, ask, want.zone), mine = c => mode === "all" || (mode === "routes" && c.kind !== "setting");
  let left = plan(await readEdge(zone, want), want);
  if (!left.length) { log("Cloudflare settings: as .github/edge.json says"); return 0; }
  if (!left.some(mine)) { left.forEach(c => log("differs · " + c.say)); return 0; }   // compare only, or a setting that a run by hand puts back; infra-watch.mjs tells it every morning
  const made = [];
  try { await apply(zone, left.filter(mine), made, log); } catch (e) { log("::error::Cloudflare refused or did not answer, the rest was not done: " + String(e.message).slice(0, 80)); }
  const bad = await siteBad(ask, want, wait);
  if (bad.length) {
    for (const m of made) { await zone("DELETE", "/workers/routes/" + m.id); log("taken off again · " + m.pattern); }
    log("::error::the site did not answer as it should after the change: " + bad.join("; ")); return 1;
  }
  left = plan(await readEdge(zone, want), want);
  left.forEach(c => log((mine(c) ? "::error::still differs · " : "differs, by hand only · ") + c.say));
  return left.some(mine) ? 1 : 0;
}

async function selftest() {
  let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } };
  // the file itself: no page, no /go, no API behind a pattern without a Worker
  const hit = (p, path) => p.endsWith("*") ? ("luchit.app" + path).startsWith(p.slice(0, -1)) : "luchit.app" + path === p, off = path => WANT.noWorker.some(p => hit(p, path));
  const { execFileSync } = await import("node:child_process"), files = execFileSync("git", ["ls-files", "-z"], { cwd: fileURLToPath(new URL("../..", import.meta.url)), encoding: "utf8", maxBuffer: 64e6 }).split("\0").filter(Boolean);
  const pages = files.filter(f => f.endsWith(".html") && !/^(worker|android|analytics|\.github)\//.test(f)).flatMap(f => ["/" + f, "/" + f.replace(/index\.html$/, "")]);
  ok(pages.length > 200 && !pages.some(off), "no page of the site is without its Worker: " + pages.filter(off).slice(0, 3));
  ok(!["/", "/?plate=1", "/go/ig", "/go", "/api/e", "/api/confirm?x=1", "/live", "/live/data", "/no-such-page"].some(off), "previews, /go, the API and the dashboard keep their Worker");
  ok(["/app.548e2bf5dd.js", "/lib/qrcode.js", "/lib/fonts/assistant-hebrew-400-normal.woff2", "/models.json", "/models.json?d=1", "/modelstats.json", "/settlements.json?v=2", "/og.png", "/og-ok.png", "/icon-192.png", "/sw.js"].every(off), "the files of a visit go straight");
  ok(WANT.noWorker.every(p => /^luchit\.app\/[^?*]+\*$/.test(p)) && new Set(WANT.noWorker).size === WANT.noWorker.length, "each pattern is a path with one * at its end (an address with a query needs it)");
  const gone = WANT.noWorker.filter(p => p !== "luchit.app/app.*" && !files.some(f => hit(p, "/" + f))); ok(!gone.length, "each pattern has a file in the repository: " + gone);
  ok(WANT.check.every(c => c.path.startsWith("/")) && WANT.check.some(c => c.path === "/") && WANT.check.some(c => c.path.startsWith("/go/")), "after a change the home page and a /go link are asked too");
  const lost = WANT.check.map(c => c.path).filter(p => !/^\/(go\/.+)?$/.test(p) && !files.includes(p.slice(1))); ok(!lost.length, "each address asked after a change is a file of the site (one that was deleted would take all the routes off again): " + lost);
  // a file the page asks from the site by its full address (SITE + "fuel.json", SITE + `cars/${id}.json`) is asked by the app as well: one left out of the list costs a request of the day's quota each time
  const asks = [...new Set([...fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8").matchAll(/\bSITE \+ ["`]([\w\-\/]*(?:\$\{\w+\})?[\w\-]*\.json)/g)].map(m => "/" + m[1].replace(/\$\{\w+\}/, "x")))], left = asks.filter(p => !off(p));
  ok(asks.length >= 6 && !left.length, `the data files the page asks from the site (${asks.length} found) go straight: ` + left);
  // a made-up Cloudflare and site
  const world = (o = {}) => {
    const s = { ssl: "full", ssl_automatic_mode: "auto", ...o.settings }, w = { s, asked: [], routes: [{ id: "a", pattern: "luchit.app/*", script: "luchit-og", request_limit_fail_open: false }, { id: "b", pattern: "luchit.app/", script: "luchit-og", request_limit_fail_open: false },
      { id: "c", pattern: "luchit.app/live*", script: "luchit-live", request_limit_fail_open: false }, { id: "x", pattern: "luchit.app/old/*" }, ...(o.routes || [])] };
    w.ask = async (url, opt = {}) => {
      const u = new URL(url), m = opt.method || "GET", J = (r, status = 200) => ({ status, json: async () => ({ success: status === 200, result: r }) });
      if (u.host === "luchit.app") { const c = WANT.check.find(x => x.path === u.pathname), st = o.siteDown?.(u.pathname, w) || c.status; return { status: st, headers: { get: () => c.type || "" } }; }
      w.asked.push(m + " " + u.pathname.split("/zones")[1]); w.auth = opt.headers.Authorization;
      if (o.status) return J(null, o.status);
      const body = opt.body && JSON.parse(opt.body), p = u.pathname.split("/zones")[1];
      if (!p) return J([{ id: "z" }]);
      if (p === "/z/workers/routes") { if (m === "GET") return J(w.routes.map(r => ({ ...r }))); if (o.stop && bare(w) >= o.stop) return J(null, 502); const r = { id: "n" + w.routes.length, ...body, request_limit_fail_open: !!body.request_limit_fail_open }; w.routes.push(r); return J(r); }
      const rt = /^\/z\/workers\/routes\/(.+)$/.exec(p);
      if (rt && m === "PUT") { if (!o.deaf) Object.assign(w.routes.find(r => r.id === rt[1]), body); return J({}); }
      if (rt && m === "DELETE") { w.routes = w.routes.filter(r => r.id !== rt[1]); return J({}); }
      const st = /^\/z\/settings\/(.+)$/.exec(p); if (m === "PATCH") s[st[1]] = body.value; return J({ id: st[1], value: s[st[1]] });
    };
    return w;
  };
  const go = async (mode, w) => { const out = []; const code = await run(mode, { pasted: `curl -H "Authorization: Bearer ${"Ab1_".repeat(10)}"`, ask: w.ask, log: x => out.push(x), wait: 1 }); return { code, out: out.join("\n"), w }; };
  const writes = w => w.asked.filter(x => !x.startsWith("GET")).length, bare = w => w.routes.filter(r => !r.script && r.pattern !== "luchit.app/old/*").length;
  let r = await go("", world()); ok(r.code === 0 && writes(r.w) === 0 && /must be custom/.test(r.out) && /fail open is off/.test(r.out) && r.w.auth === "Bearer " + "Ab1_".repeat(10), "compare only: says what differs, writes nothing, the key is taken out of the pasted command");
  r = await go("routes", world()); ok(r.code === 0 && r.w.s.ssl_automatic_mode === "auto" && r.w.routes.filter(x => x.script === "luchit-og").every(x => x.request_limit_fail_open === true) && bare(r.w) === WANT.noWorker.length && /by hand only/.test(r.out), "after a deploy: the routes only, a setting is said and left");
  ok(r.w.routes.find(x => x.id === "c").request_limit_fail_open === false && r.w.routes.some(x => x.id === "x"), "another Worker's route and a route made by hand stay as they are");
  const n0 = writes(r.w), again = await go("routes", r.w); ok(again.code === 0 && writes(again.w) === n0 && /differs · ssl_automatic_mode/.test(again.out), "nothing of its own left to do: no write, and what is left is said");
  r = await go("all", world()); ok(r.code === 0 && r.w.s.ssl_automatic_mode === "custom" && r.w.s.ssl === "full" && r.w.asked.findIndex(x => /PATCH .*ssl_auto/.test(x)) >= 0, "by hand: the encryption mode is pinned too");
  r = await go("all", r.w); ok(r.code === 0 && /as .github\/edge.json says/.test(r.out), "a second run has nothing to do");
  r = await go("all", world({ siteDown: (p, w) => p === "/models.json" && bare(w) ? 404 : 0 })); ok(r.code === 1 && bare(r.w) === 0 && r.w.routes.some(x => x.id === "x") && /taken off again/.test(r.out), "the site does not answer after the change: the new routes are taken off, nothing else is");
  r = await go("all", world({ stop: 5 })); ok(r.code === 1 && bare(r.w) === 5 && /the rest was not done: HTTP 502/.test(r.out) && /still differs/.test(r.out) && !/taken off/.test(r.out), "Cloudflare stops answering half way: the site is still checked, and the run is red");
  r = await go("all", world({ stop: 5, siteDown: (p, w) => bare(w) ? 503 : 0 })); ok(r.code === 1 && bare(r.w) === 0, "half way and the site does not answer: what was made is taken off");
  r = await go("all", world({ deaf: true })); ok(r.code === 1 && /still differs · luchit\.app\/\*/.test(r.out), "Cloudflare says yes and does nothing: told");
  r = await go("all", world({ routes: [{ id: "t", pattern: "luchit.app/lib/*", script: "someone" }] })); ok(r.code === 1 && r.w.routes.find(x => x.id === "t").script === "someone" && /belongs to someone/.test(r.out), "a pattern that belongs to a Worker is never taken over");
  const why = async st => { try { await go("all", world({ status: st })); return "none"; } catch (e) { return e.refused ? "refused" : "again"; } };
  ok(await why(403) === "refused" && await why(502) === "again", "a refused key is told apart from Cloudflare's own error");
  console.log(bad ? `edge-settings selftest: ${bad} of ${n} checks FAILED` : `edge-settings selftest ok (${n} checks)`);
  return bad ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) {
  const a = process.argv.slice(2);
  if (a.includes("--selftest")) process.exitCode = await selftest();
  else if (!process.env.CLOUDFLARE_API_TOKEN) console.log("::notice::Cloudflare settings: no CLOUDFLARE_API_TOKEN, nothing checked");
  else try { process.exitCode = await run(a.includes("--apply") ? "all" : a.includes("--apply=routes") ? "routes" : "", { pasted: process.env.CLOUDFLARE_API_TOKEN }); }
    catch (e) { console.log("::error::Cloudflare settings: " + String(e.message).slice(0, 120)); process.exitCode = 1; }
}
