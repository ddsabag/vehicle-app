// Live journeys as real visitors meet them (audit 24.12.2026): the published, minified build behind Cloudflare, in WebKit (iPhone, Mac),
// Firefox (Android), Chromium (Android, desktop) and with the Facebook and Instagram in-app user agents. One short line per step and device.
// Run through inspect.yml: script=site-journeys.mjs, queries="phase=core" (old, core, tools, share, look, static, joined with +; dev=a+b limits
// the devices). queries="local=1 base=<branch> phase=..." builds that branch on the runner and walks the copy: nothing goes to luchit.app. The nightly ui-flows.cjs walks a local copy with mocked data; this one opens the live site, so it finds what breaks only there.
// Rules it keeps: only the two made-up plates are ever printed; the app's example car prints PASS/FAIL and counts, never text or a picture; no form
// is ever sent (every write to /api/ is cut here); analytics are off (analyticsOff=1), so a run adds nothing to the visitor counts.
import fs from "node:fs";
import path from "node:path";
import http from "node:http";
import { execSync, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { probePlates } from "./datasets.mjs";
const require = createRequire(import.meta.url);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const flows = require("./ui-flows.cjs");   // measure() and the made-up cars of the nightly journeys

const Q = process.env.QUERIES || "", HERE = process.env.MOCK === "1", LOCAL = /(^|\s)local=1/.test(Q);   // HERE: a dry run in the container (Chromium only)
// ---- local=1: the published build is made here and served on this machine, so a run sends nothing to luchit.app (Cloudflare counts every file
// against the site's free daily quota: 24.12.2026) and nothing to the ministry; both names are closed on the runner, so nothing slips out either
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", svg: "image/svg+xml", png: "image/png", jpg: "image/jpeg", webp: "image/webp", woff2: "font/woff2", xml: "application/xml", txt: "text/plain; charset=utf-8" };
const serve = (dir, port = 0, o = {}) => new Promise(ok => {
  const live = new Set(), srv = http.createServer(async (q, r) => {
    const u = decodeURIComponent(new URL(q.url, "http://x").pathname), hold = o.hold ? o.hold(u) : 0; if (hold) await sleep(hold);
    let f = path.join(dir, path.normalize("/" + u)); if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, "index.html");
    const good = fs.existsSync(f); if (q.method !== "GET" && q.method !== "HEAD") { r.writeHead(405); return r.end(); }
    r.writeHead(good ? 200 : 404, { "content-type": TYPES[(good ? f : "x.html").split(".").pop()] || "application/octet-stream", "cache-control": "max-age=600" }); r.end(fs.readFileSync(good ? f : path.join(dir, "404.html")));
  });
  srv.on("connection", c => { live.add(c); c.on("close", () => live.delete(c)); });
  srv.listen(port, "127.0.0.1", () => ok({ url: `http://localhost:${srv.address().port}/`, stop: () => new Promise(done => { srv.close(done); for (const c of live) c.destroy(); }) }));
});
// base=<branch>: which pushed branch is built (main when nothing is said), so a fix can be walked in WebKit and Firefox before it is released
const BASE = (Q.match(/base=([\w./-]+)/) || [, "main"])[1], LDIR = process.env.LDIR || "/tmp/base/site";
if (LOCAL && !process.env.LDIR) {
  execSync(`rm -rf /tmp/base && mkdir -p /tmp/base && git fetch -q --depth 1 origin ${BASE} && git archive FETCH_HEAD | tar -x -C /tmp/base && cd /tmp/base && npm install --no-save --no-audit --no-fund terser@5 >/dev/null 2>&1; node .github/scripts/web-build.mjs site >/dev/null`, { stdio: ["ignore", "ignore", "inherit"], timeout: 300000, shell: "/bin/bash" });
  execSync("echo '127.0.0.1 luchit.app www.luchit.app data.gov.il' | sudo tee -a /etc/hosts >/dev/null", { stdio: "inherit" });
}
const LSRV = LOCAL ? await serve(LDIR) : null;
const SITE = (LSRV ? LSRV.url : process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/"), HOST = new URL(SITE).host;
const pick = k => (Q.match(new RegExp(`${k}=([\\w+]+)`)) || [, ""])[1].split("+").filter(Boolean);
const PHASES = pick("phase").length ? pick("phase") : ["core"], ONLY = pick("dev"), MOCK_ALL = HERE || LOCAL;   // MOCK: a dry run on a local copy
const CAR = probePlates("")[0], DEMO = "7654321", NONE = "4444444";   // CAR is never printed
const PWDIR = process.env.PWDIR || "/tmp/pwx", PWV = "1.63.0";

// ---- printing: every line passes here
const SEP = "[\\s\\-\\u2010-\\u2015\\u200e\\u200f\\u2066-\\u2069.]*", CAR_RE = new RegExp(CAR.split("").join(SEP), "g");
const clean = s => String(s).replace(CAR_RE, "[car]").replace(/(?<!\d)(\d{2,3})-(\d{2,3})-(\d{2,3})(?!\d)/g, m => [DEMO, NONE].includes(m.replace(/\D/g, "")) ? m : "[plate]")
  .replace(/(?<![\d.])\d{7,8}(?![\d.])/g, m => [DEMO, NONE].includes(m) ? m : "[n]").replace(/\s+/g, " ").trim();
const say = s => console.log((/^ {4,}/.test(s) ? "  - " : "") + clean(s).slice(0, 700));
const at = u => { try { const x = new URL(u); return (x.host === HOST ? "" : x.host) + x.pathname.replace(/\/[^/]{60,}/g, "/…").slice(0, 90); } catch { return String(u).slice(0, 40); } };

// ---- the browsers
let PW = null, AXE = "";
function install() {
  if (!process.env.PWDIR) {
    const t0 = Date.now(), run = (c, o = {}) => execSync(c, { stdio: "pipe", timeout: 15 * 60000, ...o });
    fs.mkdirSync(PWDIR, { recursive: true });
    run(`npm init -y >/dev/null && npm install --no-audit --no-fund --loglevel=error playwright@${PWV} axe-core@4.14.1`, { cwd: PWDIR });
    for (let i = 0; ; i++) try { run("npx playwright install --with-deps webkit firefox chromium", { cwd: PWDIR }); break; } catch (e) { if (i) throw e; say(`install tried again: ${String(e.stderr || e.message).split("\n").filter(Boolean).pop()}`); }
    say(`browsers installed in ${Math.round((Date.now() - t0) / 1000)} s`);
  }
  const rq = createRequire(path.join(PWDIR, "x.js"));
  PW = rq("playwright"); try { AXE = rq.resolve("axe-core/axe.min.js"); } catch { AXE = ""; }
}

const IOS = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const WV = (m = "SM-S921B") => `Mozilla/5.0 (Linux; Android 15; ${m} Build/AP3A.240905.015; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.7499.52 Mobile Safari/537.36`;
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const UA = {
  iphone: `${IOS} Version/26.1 Mobile/15E148 Safari/604.1`,
  android: ANDROID,
  fbA: `${WV()} [FB_IAB/FB4A;FBAV/541.0.0.42.80;IABMV/1;]`,
  fbI: `${IOS} Mobile/22H20 [FBAN/FBIOS;FBAV/541.0.0.41.73;FBBV/842000000;FBDV/iPhone15,2;FBMD/iPhone;FBSN/iOS;FBSV/18.7;FBSS/3;FBID/phone;FBLC/he_IL;FBOP/5]`,
  igA: `${WV("SM-A546B")} Instagram 408.0.0.51.78 Android (35/15; 450dpi; 1080x2340; samsung; SM-A546B; a54x; s5e8835; he_IL; 830000000)`,
  igI: `${IOS} Mobile/22H20 Instagram 408.0.0.28.79 (iPhone15,2; iOS 18_7; he_IL; he; scale=3.00; 1179x2556; 830000000)`,
  ffA: "Mozilla/5.0 (Android 15; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
  desk: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Safari/605.1.15",
};
// share: what the real browser has. files = navigator.share with files (Safari, Chrome on Android); text = share without files (Firefox on
// Android); none = no share at all (Android WebView, desktop Chrome on Linux and most of Windows). fb: opened from a post, with its query
const FBQ = "?utm_source=facebook&utm_medium=social&utm_campaign=audit&fbclid=IwZXh0bgNhZW0CMTEtest";
const DEV = {
  iphone: { eng: "webkit", ua: "iphone", w: 390, h: 664, sh: 844, dpr: 3, mobile: true, touch: true, share: "files" },
  a360: { eng: "chromium", ua: "android", w: 360, h: 800, dpr: 3, mobile: true, touch: true, share: "files" },
  a412: { eng: "chromium", ua: "android", w: 412, h: 915, dpr: 2.625, mobile: true, touch: true, share: "files" },
  fbA: { eng: "chromium", ua: "fbA", w: 360, h: 690, dpr: 3, mobile: true, touch: true, share: "none", q: FBQ, iab: true },
  fbI: { eng: "webkit", ua: "fbI", w: 390, h: 700, sh: 844, dpr: 3, mobile: true, touch: true, share: "files", q: FBQ, iab: true },
  fbIc: { eng: "chromium", ua: "fbI", w: 390, h: 700, dpr: 3, mobile: true, touch: true, share: "files", q: FBQ, iab: true },
  igA: { eng: "chromium", ua: "igA", w: 412, h: 780, dpr: 2.625, mobile: true, touch: true, share: "none", q: FBQ.replace("facebook", "instagram"), iab: true },
  igI: { eng: "webkit", ua: "igI", w: 393, h: 710, sh: 852, dpr: 3, mobile: true, touch: true, share: "files", q: FBQ.replace("facebook", "instagram"), iab: true },
  ffA: { eng: "firefox", ua: "ffA", w: 412, h: 800, dpr: 2.625, touch: true, share: "text" },
  d1280: { eng: "chromium", ua: "desk", w: 1280, h: 800, dpr: 1, share: "none" },
  d1920: { eng: "chromium", ua: "desk", w: 1920, h: 1080, dpr: 1, share: "none" },
  mac: { eng: "webkit", ua: "mac", w: 1440, h: 900, dpr: 2, share: "text" },
};
const want = (...ids) => ids.filter(d => !ONLY.length || ONLY.includes(d));

// what every page gets before its own code runs: analytics off, the seams a phone has and a Linux browser lacks, and a record of what the page
// did (toasts with how long each stayed, shares, copies, windows). keep: seeds of localStorage
const INIT = o => {
  try { if (/^http/.test(location.protocol)) { localStorage.setItem("analyticsOff", "1"); if (!o.sheet) localStorage.setItem("homeSheet", "1"); if (!o.snack) localStorage.setItem("webInstallAt", String(Date.now()));
    for (const [k, v] of Object.entries(o.keep || {})) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); } } catch {}
  const W = window; W.__toasts = []; W.__shared = []; W.__clip = []; W.__open = []; W.__js = []; W.__dl = [];
  const active = () => { try { return navigator.userActivation ? navigator.userActivation.isActive : null; } catch { return null; } };
  W.__tapAt = 0; addEventListener("pointerup", () => { W.__tapAt = performance.now(); }, true); addEventListener("click", e => { if (e.isTrusted) W.__tapAt = performance.now(); }, true);
  addEventListener("error", e => { if (e.message) W.__js.push(String(e.message).slice(0, 200)); }, true);
  addEventListener("unhandledrejection", e => { W.__js.push("rejection: " + String(e.reason && (e.reason.stack || e.reason.message) || e.reason).slice(0, 200)); });
  const def = (k, v) => { try { Object.defineProperty(Navigator.prototype, k, { value: v, configurable: true, writable: true }); } catch {} };
  if (o.share === "none") { try { delete Navigator.prototype.share; delete Navigator.prototype.canShare; } catch {} }
  else {
    def("canShare", d => !(d && d.files && d.files.length && o.share !== "files"));
    def("share", async d => {
      const files = []; for (const f of (d && d.files) || []) { const b = new Uint8Array(await f.arrayBuffer()); files.push({ name: f.name, type: f.type, size: f.size, head: String.fromCharCode(...b.slice(0, 5)) }); (W.__blobs = W.__blobs || []).push(f); }
      W.__shared.push({ title: d && d.title, text: d && d.text, url: d && d.url, files, active: W.__act, sinceTap: Math.round(performance.now() - W.__tapAt) });
    });
    const real = Navigator.prototype.share; def("share", function (d) { W.__act = active(); return real.call(this, d); });
  }
  try {
    const c = navigator.clipboard, wt = c && c.writeText && c.writeText.bind(c);
    if (c && wt) Object.defineProperty(Object.getPrototypeOf(c), "writeText", { configurable: true, value: async t => {
      const row = { text: String(t), active: active(), sinceTap: Math.round(performance.now() - W.__tapAt), ok: null }; W.__clip.push(row);
      if (o.clip === "deny") { row.ok = "denied"; throw new DOMException("denied", "NotAllowedError"); }
      try { await wt(t); row.ok = true; } catch (e) { row.ok = String(e && e.name || e); if (o.clip === "real") throw e; } } });
  } catch {}
  const op = W.open; W.open = function (u) { W.__open.push({ url: String(u), active: active() }); return o.openReal ? op.apply(this, arguments) : { closed: false, close() {}, focus() {}, location: {} }; };
  const ck = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) W.__dl.push({ name: this.download, href: this.href.slice(0, 5), active: active(), sinceTap: Math.round(performance.now() - W.__tapAt) }); return ck.apply(this, arguments); };
  const watch = () => { const t = document.getElementById("toast"); if (!t) return; let cur = null;
    const see = () => { const s = (t.textContent || "").trim(), on = s && getComputedStyle(t).visibility !== "hidden" && !t.hidden; if (cur && (!on || cur.t !== s)) { cur.ms = Math.round(performance.now() - cur.at); cur = null; } if (on && !cur) { cur = { t: s, at: performance.now(), ms: null }; W.__toasts.push(cur); } };
    W.__toastReset = () => { cur = null; }; new MutationObserver(see).observe(t, { childList: true, characterData: true, subtree: true, attributes: true }); };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", watch); else watch();
};

const BROWSERS = {};
const proxy = () => process.env.PWPROXY ? { proxy: { server: process.env.PWPROXY } } : {};
const browser = eng => (BROWSERS[eng] = BROWSERS[eng] || PW[eng].launch({ ...proxy(), ...(process.env.CHROME && eng === "chromium" ? { executablePath: process.env.CHROME } : {}), ...(eng === "chromium" ? { args: ["--autoplay-policy=user-gesture-required"] } : {}) }));

// ---- the ministry. real: the page talks to data.gov.il (counted); rec: the same, and the answers are kept in memory; play: those answers are
// replayed, so one lookup of the example car serves many devices; mock: the nightly journeys' made-up cars (4444444 is a made-up Mercedes there)
const TAPE = new Map(); let tapeDone = null, tapeReady = new Promise(r => { tapeDone = r; });
let govAll = 0, lastReal = 0, chain = Promise.resolve(); const looks = { n: 0 };
// real lookups go one at a time, 26 s apart (12-20 requests each; the ministry's gate allows about 80 a minute from one address)
const paced = fn => { const p = chain.then(async () => { const w = lastReal + 26000 - Date.now(); if (w > 0) await sleep(w); looks.n++; try { return await fn(); } finally { lastReal = Date.now(); } }); chain = p.catch(() => {}); return p; };
const CORS = { "access-control-allow-origin": "*" };
async function gov(ctx, mode) {
  if (mode === "real" || mode === "none") return;
  await ctx.route(/^https:\/\/data\.gov\.il\//, async r => {
    const u = r.request().url();
    if (mode === "mock") return flows.govRoute(r, "");
    if (mode === "play") { const h = TAPE.get(u) || (/[?&]limit=0\b/.test(u) ? { status: 200, body: JSON.stringify({ success: true, result: { records: [], total: 120000 } }) } : null); if (!h) { TAPE.miss = (TAPE.miss || 0) + 1; return r.fulfill({ status: 200, headers: CORS, contentType: "application/json", body: JSON.stringify({ success: true, result: { records: [], total: 0 } }) }); } return r.fulfill({ status: h.status, headers: CORS, contentType: "application/json", body: h.body }); }
    try { const res = await r.fetch({ timeout: 30000 }), body = await res.text(); if (res.status() === 200) TAPE.set(u, { status: 200, body }); await r.fulfill({ response: res, body }); } catch { await r.abort().catch(() => {}); }
  });
}

// ---- pictures for the eye, of the sample and the made-up car only (out/ goes to a public branch)
const shot = async (p, name, full) => { try { fs.mkdirSync("out/j", { recursive: true }); const f = `out/j/${name.replace(/[^\w-]+/g, "_")}.jpg`; const h = full ? await p.evaluate(() => Math.min(3600, document.documentElement.scrollHeight)) : 0, w = full ? await p.evaluate(() => innerWidth) : 0; await p.screenshot({ path: f, type: "jpeg", quality: 50, scale: "css", ...(full ? { fullPage: true, clip: { x: 0, y: 0, width: w, height: h } } : {}), animations: "disabled", timeout: 15000 }); return f; } catch { return ""; } };

// ---- one device's visit
class Bad extends Error {}
const need = (ok, why) => { if (!ok) throw new Bad(why); };
const ALL = [];   // every line's outcome, for the tally at the end
const ABORT = /ERR_ABORTED|cancelled|BINDING_ABORTED|Load request|interrupted|frame was detached|due to access control checks/i;
async function open(id, o = {}) {
  const d = DEV[id], b = await browser(d.eng);
  const opt = { viewport: { width: d.w, height: d.h }, ...(d.sh ? { screen: { width: d.w, height: d.sh } } : {}), deviceScaleFactor: d.dpr, userAgent: UA[d.ua], hasTouch: !!d.touch, ...(d.eng !== "firefox" && d.mobile ? { isMobile: true } : {}),
    locale: "he-IL", timezoneId: "Asia/Jerusalem", colorScheme: o.dark ? "dark" : "light", acceptDownloads: true, serviceWorkers: o.sw === false ? "block" : "allow", ignoreHTTPSErrors: MOCK_ALL };
  const ctx = await b.newContext(opt);
  await ctx.addInitScript(INIT, { share: d.share, keep: o.keep, sheet: o.sheet, snack: o.snack, clip: o.clip, openReal: o.openReal });
  // no write ever reaches the site's own API
  const writes = []; await ctx.route(u => u.host === HOST && u.pathname.startsWith("/api/"), r => { if (r.request().method() === "GET") return r.continue(); writes.push(`${r.request().method()} ${at(r.request().url())}`); return r.abort(); });
  if (MOCK_ALL) await ctx.route(/^https:\/\/luchit\.app\//, async r => { try { const x = await fetch(SITE + new URL(r.request().url()).pathname.slice(1)); return r.fulfill({ status: x.status, headers: CORS, contentType: x.headers.get("content-type") || "", body: Buffer.from(await x.arrayBuffer()) }); } catch { return r.abort(); } });
  if (MOCK_ALL) await ctx.route(/^https:\/\/(raw\.githubusercontent\.com|cdn\.jsdelivr\.net)\//, r => { try { const f = execFileSync("curl", ["-sS", "--max-time", "20", "-w", "\n%{http_code}", r.request().url()], { maxBuffer: 1 << 27 }); const i = f.lastIndexOf(10); return r.fulfill({ status: +f.subarray(i + 1).toString() || 502, headers: CORS, contentType: /\.js(\?|$)/.test(r.request().url()) ? "text/javascript" : "application/json", body: f.subarray(0, i) }); } catch { return r.abort(); } });
  await gov(ctx, MOCK_ALL && o.gov !== "none" ? "mock" : o.gov || "mock");
  const k = { id, d, ctx, o, writes, ev: [], govN: 0, fails: 0, steps: 0 };
  const watch = p => {
    p.on("pageerror", e => k.ev.push({ t: "js", m: String(e.message || e).split("\n")[0].slice(0, 220) + (e.stack ? " @ " + (String(e.stack).split("\n").find(l => /app\.|:\d+:\d+/.test(l)) || "").trim().replace(/https?:\/\/[^/]+/, "").slice(0, 80) : "") }));
    p.on("console", m => { if (m.type() === "error") k.ev.push({ t: "console", m: (x => /^The Content Security Policy/.test(x) ? "CSP … " + x.slice(-170) : x.slice(0, 220))(m.text().split("\n")[0].replace(/https?:\/\/[^\s'")]+/g, at)) }); });
    p.on("request", r => { if (/^https:\/\/data\.gov\.il\//.test(r.url())) { k.govN++; if (o.gov === "real" || o.gov === "rec") govAll++; } });
    p.on("requestfailed", r => { const f = (r.failure() || {}).errorText || ""; k.ev.push({ t: ABORT.test(f) ? "cut" : "net", m: `${at(r.url())} ${f}`.slice(0, 200) }); });
    p.on("response", r => { if (r.status() >= 400) k.ev.push({ t: "http", m: `${r.status()} ${at(r.url())}` }); });
    p.on("requestfinished", r => { try { const t = r.timing(); if (t.responseEnd > 3000 && t.responseEnd < 120000) k.ev.push({ t: "slow", m: `${at(r.url())} ${Math.round(t.responseEnd)} ms` }); } catch {} });
    p.on("dialog", x => { k.ev.push({ t: "dialog", m: `${x.type()}: ${x.message().slice(0, 80)}` }); x.dismiss().catch(() => {}); });
    p.on("crash", () => k.ev.push({ t: "js", m: "the page crashed" }));
    p.on("download", x => { k.dl = k.dl || []; k.dl.push(x); });
  };
  ctx.on("page", watch);
  k.page = await ctx.newPage(); k.page.setDefaultTimeout(12000);
  k.loc = sel => k.page.locator(sel).filter({ visible: true }).first();
  k.tap = (sel, t = 8000) => d.touch ? k.loc(sel).tap({ timeout: t }) : k.loc(sel).click({ timeout: t });
  k.has = async sel => (await k.page.locator(sel).filter({ visible: true }).count()) > 0;
  k.go = (u = "", w = "load") => k.page.goto(SITE + u, { waitUntil: w, timeout: 45000 });
  k.step = async (name, fn, { ms = 60000, quiet } = {}) => {
    const mark = k.ev.length, g0 = k.govN, t0 = Date.now(); let note = "", bad = "", tm;
    try { note = await Promise.race([fn(), new Promise((_, no) => { tm = setTimeout(() => no(new Bad(`no end after ${ms / 1000} s`)), ms); })]) || ""; }
    catch (e) { bad = e instanceof Bad ? e.message : "threw: " + String(e.message || e).replace(/\u001b\[\d+m/g, "").split("\n").filter(Boolean).slice(0, 2).join(" / ").slice(0, 260); }
    finally { clearTimeout(tm); }
    await sleep(120);
    const ev = k.ev.slice(mark).filter(e => !/catalog-data\/r\/9\.json/.test(e.m) && !(e.t === "console" && /status of 404/.test(e.m) && k.ev.some(x => /catalog-data\/r\/9\.json/.test(x.m)))), js = ev.filter(e => e.t === "js"), ours = ev.filter(e => (e.t === "net" || e.t === "http") && !/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(e.m.replace(/^\d{3} /, "")) || ((e.t === "net" || e.t === "http") && /raw\.githubusercontent/.test(e.m)));
    const errs = [...js, ...ours]; if (errs.length && !bad) bad = `${errs.length} error(s)`;
    k.steps++; if (bad) k.fails++; ALL.push({ id, name, bad: !!bad });
    if (!quiet || bad) say(`${bad ? "FAIL" : "PASS"} ${id} · ${name} · ${Date.now() - t0} ms${k.govN > g0 ? ` · ministry ${k.govN - g0}` : ""}${bad ? " · " + bad : ""}${note ? " · " + note : ""}`);
    const seen = new Map(); for (const e of ev) if (e.t !== "cut") { const s = `${e.t}: ${e.m}`; seen.set(s, (seen.get(s) || 0) + 1); }
    for (const [s, n] of [...seen].slice(0, 6)) say(`     ${id} ${n > 1 ? n + "x " : ""}${s}`);
    return !bad;
  };
  k.did = () => k.page.evaluate(() => ({ toasts: window.__toasts || [], shared: window.__shared || [], clip: window.__clip || [], open: window.__open || [], js: window.__js || [], dl: window.__dl || [] }));
  k.clear = () => k.page.evaluate(() => { for (const n of ["__toasts", "__shared", "__clip", "__open", "__dl"]) window[n] = []; if (window.__toastReset) window.__toastReset(); });
  k.end = async () => { if (writes.length) say(`     ${id} writes to /api/ cut: ${writes.join(", ")}`); await ctx.close().catch(() => {}); };
  return k;
}

// ---- reading the page
const state = p => p.evaluate(() => {
  const dg = s => (s || "").replace(/\D/g, ""), vis = e => { if (!e) return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0 && getComputedStyle(e).visibility !== "hidden"; };
  const out = document.getElementById("out"), mp = document.querySelector("#chead .mini-plate"), tabs = [...document.querySelectorAll("#out .tabs [data-tab]")], msg = document.querySelector("#out .msg[role=alert], #out .msg.edge");
  return { screen: document.body.dataset.screen || "", home: !!document.getElementById("homeMark"), plate: mp ? dg(mp.textContent) : "", tabs: tabs.map(b => b.dataset.tab), cur: (tabs.find(b => b.getAttribute("aria-selected") === "true") || { dataset: {} }).dataset.tab || "",
    cards: document.querySelectorAll("#out section.card").length, partial: /חלק ממאגרי משרד התחבורה לא ענו/.test(out ? out.textContent : ""), demo: /רכב לדוגמה/.test(document.body.innerText), msg: msg ? msg.innerText.replace(/\s+/g, " ").trim() : "",
    btns: msg ? [...document.querySelectorAll("#out button, #out a")].filter(vis).map(e => e.innerText.replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 6) : [], len: out ? out.innerText.length : 0, hash: location.hash.length, title: document.title, sheet: [...document.querySelectorAll(".sheet:not([hidden])")].filter(vis).map(e => e.id)[0] || "",
    over: document.documentElement.scrollWidth - innerWidth, field: (document.getElementById("plate") || {}).value || "", y: Math.round(scrollY) };
});
const settled = (p, ms = 40000) => p.waitForFunction(() => document.querySelector("#chead .mini-plate") || document.querySelector("#out .msg.edge") || document.querySelector("#out .msg[role=alert]"), null, { timeout: ms }).then(() => sleep(250));
const homeUp = (p, ms = 25000) => p.waitForSelector("#homeMark", { state: "attached", timeout: ms });
// a plate typed as a person types it: a tap on the field, the digits one by one, then the search key of the phone's keyboard or the button
async function type(k, plate, how = "go") {
  const field = k.d.w >= 1000 && await k.has("#bnPlate") && !(await k.has("#plate")) ? "#bnPlate" : "#plate";
  if (!(await k.has(field))) { await k.tap("#bnav [data-nav=search]"); if (!(await k.has(field))) await k.tap("#bnav [data-nav=search]"); }
  await k.tap(field); await k.page.fill(field, ""); await k.page.keyboard.type(plate, { delay: 35 });
  const v = await k.page.inputValue(field); need(v.replace(/\D/g, "") === plate, `the field holds ${v.length} characters, not the plate typed`);
  if (how === "enter" || field === "#bnPlate") await k.page.keyboard.press("Enter"); else await k.tap("#go");
}
const small = m => [m.over > 1 ? `wider than the screen by ${m.over} px` : "", m.outside.length ? `outside: ${m.outside.slice(0, 3).join(" | ")}` : "", m.overlaps.length ? `overlap: ${m.overlaps.slice(0, 3).join(" | ")}` : "", m.clipped.length ? `cut: ${m.clipped.slice(0, 3).join(" | ")}` : ""].filter(Boolean).join("; ");

// ---- 1. the core journey
async function core(id, mode, noNone) {
  const real = mode !== "play", d = DEV[id], k = await open(id, { gov: mode, sw: mode === "play" && d.eng !== "chromium" ? false : undefined }), p = k.page;
  const look = fn => real && !MOCK_ALL ? paced(fn) : fn();
  await k.step("home", async () => {
    const r = await k.go(d.q || ""); need(r && r.status() === 200, `HTTP ${r && r.status()}`); await homeUp(p);
    const t = await p.evaluate(() => { const n = performance.getEntriesByType("navigation")[0] || {}, rs = performance.getEntriesByType("resource"); return { ttfb: Math.round(n.responseStart), dcl: Math.round(n.domContentLoadedEventEnd), load: Math.round(n.loadEventEnd), n: rs.length, app: (document.querySelector('script[src*="/app."]') || {}).src || "", iab: typeof IN_APP_BROWSER !== "undefined" ? IN_APP_BROWSER : null, ver: typeof APP_VERSION !== "undefined" ? APP_VERSION : "" }; });
    const s = await state(p); need(s.over <= 1, `wider than the screen by ${s.over} px`); need(!d.iab === !t.iab, `in-app browser detected: ${t.iab}`);
    return `first byte ${t.ttfb}, script ready ${t.dcl}, load ${t.load} ms, ${t.n} files, ${at(t.app)} v${t.ver}`;
  });
  await k.step("a number too short", async () => { await type(k, "123"); await sleep(300); const s = await state(p); need(/5 עד 8 ספרות/.test(s.msg), `message: ${s.msg || "none"}`); need(!(await p.isDisabled("#go").catch(() => false)), "the button stayed off"); });
  await k.step("the sample car", async () => { const t0 = Date.now(); await type(k, DEMO, "enter"); await settled(p); const s = await state(p); need(s.plate === DEMO, `no sample car: ${s.msg}`); need(s.demo, "the page does not say it is a sample"); return `${Date.now() - t0} ms, ${s.tabs.length} tabs, ${s.cards} cards`; });
  await k.step("its tabs and folds", async () => {
    const tabs = (await state(p)).tabs, notes = []; let folds = 0, bad = [];
    for (const t of tabs) {
      await k.tap(`#out .tabs [data-tab=${t}]`); await sleep(350); const s = await state(p); if (s.cur !== t) { bad.push(`tab ${t} did not open (${s.cur})`); continue; }
      const heads = p.locator("#tabpanel [data-fold]").filter({ visible: true }), n = await heads.count();
      for (let i = 0; i < n; i++) { const h = heads.nth(i), was = await h.getAttribute("aria-expanded"); try { if (d.touch) await h.tap({ timeout: 4000, position: { x: 30, y: 12 } }); else await h.click({ timeout: 4000, position: { x: 30, y: 12 } }); } catch (e) { bad.push(`fold ${i + 1} of ${t}: ${String(e.message).split("\n")[0].slice(0, 80)}`); continue; } folds++; const now = await h.getAttribute("aria-expanded"); if (now === was) bad.push(`fold ${i + 1} of ${t} did not move`); }
      const m = await flows.measure(p), sm = small(m); notes.push(`${t} ${s.cards}`); if (m.over > 1 || m.overlaps.length) bad.push(`${t}: ${sm}`);
    }
    need(!bad.length, bad.slice(0, 4).join("; ")); return `cards ${notes.join(", ")}; ${folds} folds moved`;
  }, { ms: 120000 });
  await k.step("Back and Forward", async () => {
    let s = await state(p); if (s.cur === "overview" && s.tabs.length > 1) { await k.tap(`#out .tabs [data-tab=${s.tabs[1]}]`); await sleep(300); }
    await p.goBack({ waitUntil: "commit" }).catch(() => {}); await sleep(600); s = await state(p); need(s.plate === DEMO && s.cur === "overview", `Back from a tab: car ${s.plate || "none"}, tab ${s.cur}, screen ${s.screen}`);
    await p.goBack({ waitUntil: "commit" }).catch(() => {}); await sleep(600); s = await state(p); need(s.home && !s.plate && new URL(p.url()).host === HOST, `second Back: screen ${s.screen}, home ${s.home}, at ${at(p.url())}`);
    await p.goForward({ waitUntil: "commit" }).catch(() => {}); await sleep(900); const f = await state(p); return `overview, home; Forward: ${f.plate ? "the car" : f.home ? "stays on home" : f.screen}`;
  });
  await k.step("reload on the car", async () => { if ((await state(p)).plate !== DEMO) { await type(k, DEMO, "enter"); await settled(p); } await p.reload({ waitUntil: "load" }); await settled(p); const s = await state(p); need(s.plate === DEMO, `after a reload: ${s.screen} ${s.msg}`); return `tab ${s.cur}`; });
  if (!noNone) await k.step("a number in no register", async () => { const t0 = Date.now(); await look(async () => { await type(k, NONE); await settled(p); }); const s = await state(p); need(!s.plate, "a car came up"); need(/לא נמצא רכב עם המספר/.test(s.msg), `message: ${s.msg}`); return `${real ? Date.now() - t0 + " ms incl. the wait, " : ""}says: "${s.msg.slice(0, 230)}" next: ${s.btns.join(" | ").slice(0, 160) || "nothing to press"}`; }, { ms: 200000 });
  const okCar = async () => { const s = await state(p); need(s.plate === CAR, `no car page (${s.msg ? "a message of " + s.msg.length + " characters: " + (/לא נמצא/.test(s.msg) ? "not found" : /לא עונים|לא מחזיר/.test(s.msg) ? "the ministry does not answer" : "other") : s.screen})`); need(s.tabs.length >= 3 && s.cards >= 3 && s.len > 600, `thin page: ${s.tabs.length} tabs, ${s.cards} cards`); return `${s.tabs.length} tabs, ${s.cards} cards, partial note ${s.partial ? "YES" : "no"}`; };
  const got = await k.step("the example car", async () => { let ms = 0; await look(async () => { const t0 = Date.now(); await type(k, CAR); await settled(p); ms = Date.now() - t0; }); return `${ms} ms, ` + await okCar(); }, { ms: 200000 });
  if (mode === "rec") tapeDone();
  if (got) {
    await k.step("its tabs", async () => { const tabs = (await state(p)).tabs, n = []; for (const t of tabs) { await k.tap(`#out .tabs [data-tab=${t}]`); await sleep(500); const s = await state(p), m = await flows.measure(p); need(s.cur === t && s.cards > 0, `tab ${t}: ${s.cards} cards`); need(m.over <= 1, `tab ${t} is wider than the screen by ${m.over} px`); n.push(`${s.cards}${m.overlaps.length || m.outside.length || m.clipped.length ? ` (overlap ${m.overlaps.length}, outside ${m.outside.length}, cut ${m.clipped.length})` : ""}`); } return "cards per tab " + n.join(", "); }, { ms: 90000 });
    if (mode === "real" || mode === "rec") await k.step("a reload on the example car", async () => { await look(async () => { await p.reload({ waitUntil: "load" }); await settled(p); }); return okCar(); }, { ms: 200000 });
    await k.step("saving it", async () => { await k.tap("#chead [data-act=save]"); await sleep(700); const on = await p.evaluate(() => { const b = document.querySelector("#chead [data-act=save]"); return b && b.getAttribute("aria-pressed"); }); need(on === "true", `the star says ${on}`); await k.tap("#bnav [data-nav=cars]"); await p.waitForSelector("#carsHead", { state: "attached" }); const n = await p.locator("#out [data-open]").filter({ visible: true }).count(); need(n >= 1, "the saved list is empty"); return `${n} on the list`; });
    await k.step("the saved list after a reload", async () => { await p.reload({ waitUntil: "load" }); await p.waitForFunction(() => document.getElementById("carsHead") || document.getElementById("homeMark") || document.querySelector("#chead .mini-plate"), null, { timeout: 25000 }); await sleep(800); let s = await state(p); const where = s.screen; if (s.screen !== "cars") await k.tap("#bnav [data-nav=cars]"); await sleep(500); const n = await p.locator("#out [data-open]").filter({ visible: true }).count(); need(n >= 1, "the car is gone from the list"); return `opens on ${where}, ${n} on the list`; });
  }
  const js = (await k.did().catch(() => ({ js: [] }))).js; if (js.length) say(`     ${id} errors the page itself saw: ${[...new Set(js)].slice(0, 3).join(" | ")}`);
  say(`==== ${id} (${d.eng}): ${k.steps - k.fails}/${k.steps} steps passed, ministry requests ${k.govN}${real ? "" : " (replayed)"}`);
  await k.end();
}

// ---- 0. old Safari: the same page in Playwright's WebKit of March 2022 (15.4), August 2022 (16.0) and March 2023 (16.4), each in its own container
const OLD_JS = `
const {webkit, devices} = require("playwright");
(async () => {
  const b = await webkit.launch(), SITE = process.env.SITE;
  for (const [name, dev] of [["iPhone", devices["iPhone 12"]]]) {
    const ctx = await b.newContext({...dev, locale: "he-IL", timezoneId: "Asia/Jerusalem"}); await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} });
    const p = await ctx.newPage(), er = []; p.on("pageerror", e => er.push(String(e.message).split("\\n")[0].slice(0, 160)));
    let look = null; try { look = await p.evaluate(() => { try { return new RegExp("(?<=a)b").test("ab"); } catch (e) { return String(e.message); } }); } catch {}
    await p.goto(SITE, {waitUntil: "load", timeout: 60000}); await p.waitForTimeout(6000);
    const st = () => p.evaluate(() => ({home: !!document.getElementById("homeMark"), out: (document.getElementById("out") || {innerText: ""}).innerText.length, plate: !!document.getElementById("plate"), app: typeof renderResult, nav: [...document.querySelectorAll("#bnav button")].length, car: !!document.querySelector("#chead .mini-plate"), sheet: [...document.querySelectorAll(".sheet:not([hidden])")].length, body: document.body.innerText.replace(/\\s+/g, " ").trim().slice(0, 260), url: location.pathname + (location.search ? "?" + location.search.slice(1).replace(/=.*/, "=…") : "")}));
    const a = await st(); console.log("OLD " + b.version() + " " + name + " lookbehind: " + look + " | errors: " + (er.slice(0, 3).join(" | ") || "none"));
    console.log("OLD   home drawn " + a.home + ", app script alive " + a.app + ", text in the page's body " + a.out + " characters, plate field " + a.plate + ", bar buttons " + a.nav); console.log("OLD   what is on the screen: " + a.body);
    try { await p.fill("#plate", "7654321"); await p.tap("#go", {timeout: 5000}); await p.waitForTimeout(5000); const c = await st(); console.log("OLD   after a search: car page " + c.car + ", address " + c.url + ", text " + c.out + " characters, errors " + er.length); } catch (e) { console.log("OLD   the search: " + String(e.message).split("\\n")[0]); }
    try { await p.tap("#bnav [data-nav=cars]", {timeout: 4000}); await p.waitForTimeout(800); console.log("OLD   the cars button: " + await p.evaluate(() => !!document.getElementById("carsHead"))); } catch (e) { console.log("OLD   the cars button: " + String(e.message).split("\\n")[0]); }
    await ctx.close();
  }
  await b.close();
})().catch(e => { console.log("OLD failed: " + String(e.message).split("\\n")[0]); process.exit(0); });`;
const OLD2_JS = `
const {webkit, devices} = require("playwright"), https = require("https");
const get = (u, n = 3) => new Promise((ok, no) => https.get(u, r => { let b = []; r.on("data", c => b.push(c)); r.on("end", () => ok(Buffer.concat(b).toString("utf8"))); }).on("error", e => n ? get(u, n - 1).then(ok, no) : no(e)));
(async () => {
  const b = await webkit.launch(), SITE = process.env.SITE, ctx = await b.newContext({...devices["iPhone 12"], locale: "he-IL", timezoneId: "Asia/Jerusalem"});
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {}
    try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {}
    window.__t = []; window.__s = []; Object.defineProperty(Navigator.prototype, "canShare", {value: () => true, configurable: true}); Object.defineProperty(Navigator.prototype, "share", {value: async d => { window.__s.push(((d.files || [])[0] || {}).name + " " + ((d.files || [])[0] || {}).size); }, configurable: true});
    window.open = u => { window.__s.push("window " + String(u).slice(0, 40)); return null; };
    addEventListener("DOMContentLoaded", () => { const t = document.getElementById("toast"); if (t) new MutationObserver(() => { if (t.textContent.trim()) window.__t.push(t.textContent.trim()); }).observe(t, {childList: true, characterData: true, subtree: true}); }); });
  let cut = 0; await ctx.route(/\\/app\\.[0-9a-f]{10}\\.js/, async r => { let c = await get(r.request().url()); c = c.replace(/\\(\\?<[=!](?:[^()\\\\\\[]|\\\\.|\\[(?:[^\\]\\\\]|\\\\.)*\\])*\\)/g, () => { cut++; return ""; }); await r.fulfill({status: 200, contentType: "text/javascript; charset=utf-8", body: c}); });
  await ctx.route(/data\\.gov\\.il/, r => r.fulfill({status: 200, headers: {"access-control-allow-origin": "*"}, contentType: "application/json", body: JSON.stringify({success: true, result: {records: [], total: /limit=0/.test(r.request().url()) ? 120000 : 0}})}));
  const p = await ctx.newPage(), er = []; p.on("pageerror", e => er.push(String(e.message).split("\\n")[0].slice(0, 160))); p.setDefaultTimeout(9000);
  const say = (n, x) => { console.log("OLD2 " + b.version() + " " + n + ": " + x + (er.length ? " | errors: " + [...new Set(er)].slice(0, 3).join(" | ") : "")); er.length = 0; };
  const st = (n, f) => f().then(x => say(n, x || "ok"), e => say(n, "NO: " + String(e.message).split("\\n")[0].slice(0, 140)));
  const wait = ms => p.waitForTimeout(ms), over = () => p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  const pic = n => p.screenshot({path: "/w/pics/" + b.version() + "-" + n + ".jpg", type: "jpeg", quality: 60, fullPage: true}).catch(() => {});
  await st("home", async () => { await p.goto(SITE, {waitUntil: "load", timeout: 60000}); await p.waitForSelector("#homeMark", {state: "attached", timeout: 15000}); await wait(800); await pic("home"); return cut + " lookbehinds taken out, too wide by " + await over(); });
  await st("the sample car", async () => { await p.fill("#plate", "7654321"); await p.tap("#go"); await p.waitForSelector("#chead .mini-plate"); await wait(600); await pic("car"); return await p.evaluate(() => document.querySelectorAll("#out .tabs [data-tab]").length + " tabs, " + document.querySelectorAll("#out section.card").length + " cards"); });
  for (const t of ["recalls", "buy", "specs", "overview"]) await st("tab " + t, async () => { await p.tap("#out .tabs [data-tab=" + t + "]"); await wait(400); return await p.evaluate(() => document.querySelectorAll("#out section.card").length + " cards") + ", too wide by " + await over(); });
  const out = () => p.evaluate(() => { const x = "gave " + (window.__s.join(", ") || "nothing") + "; said " + (window.__t.join(" / ") || "nothing"); window.__s = []; window.__t = []; return x; });
  await st("the share picture", async () => { await p.tap("#chead [data-act=share]"); await wait(5000); return out(); });
  await st("the PDF", async () => { await p.tap("#chead [data-act=cmenu]"); await p.tap(".ch-menu [data-act=pdfReport]"); await wait(12000); return out(); });
  await st("the model search", async () => { await p.goto(SITE, {waitUntil: "load"}); await p.waitForSelector("#homeMark", {state: "attached"}); await p.tap("#out [data-act=compareHome]"); await p.fill("#mq", "SUV עד 130 אלף"); await p.waitForSelector("#mres [data-mg]"); const n = await p.locator("#mres [data-mg]").count(); await p.locator("#mres [data-mg]").first().tap(); await p.waitForSelector("#mres [data-mi]", {timeout: 20000}); await p.locator("#mres [data-mi]").first().tap(); await p.waitForSelector("#out .cmp-h", {timeout: 20000}); await wait(500); await pic("compare"); return n + " models, the comparison opens"; });
  await st("the market", async () => { await p.goto(SITE, {waitUntil: "load"}); await p.waitForSelector("#homeMark", {state: "attached"}); await p.tap("#out [data-act=market]"); await p.waitForSelector("#out [data-mkmode]", {timeout: 20000}); return await p.evaluate(() => document.querySelectorAll("#out section.card").length + " cards"); });
  await st("cars and alerts", async () => { await p.tap("#bnav [data-nav=cars]"); await p.waitForSelector("#carsHead", {state: "attached"}); await p.tap("#bnav [data-nav=alerts]"); await p.waitForSelector("#alertsHead", {state: "attached"}); return "both open"; });
  await b.close();
})().catch(e => { console.log("OLD2 failed: " + String(e.message).split("\\n")[0]); process.exit(0); });`;
async function old2() {
  const dir = "/tmp/oldwk2"; fs.mkdirSync(path.join(dir, "pics"), { recursive: true }); fs.chmodSync(path.join(dir, "pics"), 0o777); fs.writeFileSync(path.join(dir, "old.js"), OLD2_JS);
  for (const v of ["1.20.0", "1.25.0"]) try {
    const o = execSync(`docker run --rm --ipc=host -e SITE=${SITE} -v ${dir}:/w -w /w mcr.microsoft.com/playwright:v${v}-focal bash -c "mkdir -p /x && cd /x && npm init -y >/dev/null 2>&1 && npm i --no-audit --no-fund playwright@${v} >/dev/null 2>&1; cp /w/old.js /x/ && timeout 240 node old.js"`, { stdio: "pipe", timeout: 10 * 60000, maxBuffer: 1 << 24 }).toString();
    for (const l of o.split("\n").filter(l => /^OLD/.test(l))) say(l);
  } catch (e) { say(`OLD2 ${v} did not run: ${String(e.stderr || e.message).split("\n").filter(Boolean).slice(-2).join(" / ").slice(0, 240)}`); }
  try { fs.mkdirSync("out/j", { recursive: true }); for (const f of fs.readdirSync(path.join(dir, "pics"))) fs.copyFileSync(path.join(dir, "pics", f), path.join("out/j", "old-" + f)); } catch {}
}
async function old() {
  try { const r = await fetch(SITE + "build.txt", { headers: { "cache-control": "no-cache" } }); say(`live build ${(await r.text()).trim().slice(0, 12)}`); } catch (e) { say(`build.txt: ${e.message}`); }
  const dir = "/tmp/oldwk"; fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, "old.js"), OLD_JS);
  for (const [v, os] of [["1.20.0", "focal"], ["1.25.0", "focal"], ["1.32.0", "focal"]]) {
    const t0 = Date.now();
    try {
      const o = execSync(`docker run --rm --ipc=host -e SITE=${SITE} -v ${dir}:/w -w /w mcr.microsoft.com/playwright:v${v}-${os} bash -c "mkdir -p /x && cd /x && npm init -y >/dev/null 2>&1 && npm i --no-audit --no-fund playwright@${v} >/dev/null 2>&1; cp /w/old.js /x/ && timeout 150 node old.js"`, { stdio: "pipe", timeout: 9 * 60000, maxBuffer: 1 << 24 }).toString();
      for (const l of o.split("\n").filter(l => /^OLD/.test(l))) say(`${l}`); say(`OLD   (Playwright ${v}, ${Math.round((Date.now() - t0) / 1000)} s)`);
    } catch (e) { say(`OLD ${v} did not run: ${String(e.stderr || e.message).split("\n").filter(Boolean).slice(-2).join(" / ").slice(0, 240)}`); }
  }
}

// ---- the run
const T0 = Date.now();
async function pool(n, jobs) { const q = [...jobs]; await Promise.all(Array.from({ length: Math.min(n, q.length) }, async () => { for (let j; (j = q.shift());) await j().catch(e => say(`FAIL a device's run stopped: ${String(e.message).split("\n")[0]}`)); })); }
const RUN = {
  old, old2,
  // the example car for real, where run 1 met the ministry's pace limit: the iPhone's lookup and a reload, and Firefox's reload
  async real() { await sleep(1000); for (const i of want("iphone", "ffA")) await core(i, "real", true); },
  async core() {
    if (!MOCK_ALL) try { const r = await fetch(SITE + "build.txt", { headers: { "cache-control": "no-cache" } }); say(`live build ${(await r.text()).trim().slice(0, 12)}`); } catch (e) { say(`build.txt: ${e.message}`); }
    const first = want("a360"), realToo = want("iphone", "ffA"), rest = want("fbA", "fbI", "fbIc", "igA", "igI", "a412", "d1280", "d1920", "mac");
    if (!first.length) tapeDone();
    await pool(3, [...first.map(i => () => core(i, "rec").finally(() => tapeDone())), ...realToo.map(i => () => core(i, "real")), ...rest.map(i => async () => { await tapeReady; await core(i, "play"); })]);
    say(`replayed requests with no recorded answer: ${TAPE.miss || 0}`);
  },
};
// a photo of the made-up plate, for the camera reader
let PNG = null;
async function platePng() {
  if (PNG) return PNG; const c = await (await browser("chromium")).newContext({ viewport: { width: 1000, height: 700 } }), p = await c.newPage();
  await p.setContent(`<body style="margin:0;background:#5b6470;display:grid;place-items:center;height:700px"><div style="background:#f6c500;border:6px solid #111;border-radius:14px;font:bold 150px Arial,sans-serif;color:#111;padding:6px 44px;direction:ltr">76-543-21</div></body>`);
  PNG = await p.screenshot(); await c.close(); return PNG;
}
const SHARED = { open, need, say, clean, state, settled, homeUp, type, small, want, pool, flows, sleep, at, SITE, HOST, DEV, DEMO, NONE, MOCK_ALL, HERE, LOCAL, LDIR, serve, axe: () => AXE, paced, Bad, platePng, shot, core, browser };
for (const part of ["site-journeys-more.mjs", "site-journeys-edge.mjs"]) { const f = path.join(path.dirname(new URL(import.meta.url).pathname), part); if (fs.existsSync(f)) Object.assign(RUN, (await import(f)).default(SHARED)); }
say(`site journeys: ${PHASES.join(", ")}${ONLY.length ? " on " + ONLY.join(", ") : ""}`);
if (LOCAL) say(`a local copy of ${BASE}: ${execSync("git rev-parse --short FETCH_HEAD 2>/dev/null || echo here", { shell: "/bin/bash" }).toString().trim()}, ${fs.readdirSync(LDIR).filter(f => /^app\./.test(f)).join()}; luchit.app is closed here (${execSync("getent hosts luchit.app data.gov.il | cut -d' ' -f1 | sort -u | tr '\\n' ' ' || true", { shell: "/bin/bash" }).toString().trim() || "no address"}), nothing goes to it`);
if (PHASES.some(p => !/^old/.test(p))) install();
for (const ph of PHASES) { if (!RUN[ph]) { say(`no phase ${ph}`); continue; } say(`---- ${ph}`); try { await RUN[ph](); } catch (e) { say(`FAIL phase ${ph}: ${String(e.stack || e.message).split("\n").slice(0, 2).join(" / ")}`); } }
for (const b of Object.values(BROWSERS)) await (await b).close().catch(() => {});
const bad = ALL.filter(x => x.bad); say(`done in ${Math.round((Date.now() - T0) / 1000)} s: ${ALL.length - bad.length}/${ALL.length} steps passed; real lookups ${looks.n}, ministry requests from real lookups ${govAll}`);
process.exit(0);
