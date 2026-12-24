// Audit 24.12.2026, part "links": every page and every link of the live site, as it is served (build, Workers, redirects, caching).
// Run by hand through inspect.yml (the dev container cannot reach luchit.app). It only reads: GET and HEAD, no form is sent, nothing under
// /api/ is written, about 4 requests at a time. The log is public: it prints addresses, statuses, headers, titles; no plate but the sample one.
//   -f inputs[script]=site-crawl-2412.mjs  -f inputs[queries]=crawl,ext,routes,headers,browser     (parts; default = these five)
//                                             inputs[queries]=speed                                (Lighthouse on the runner)
// Every record is one line that starts with "@@J " (JSON), so a reader can take the log apart; lines without it are for people.
import fs from "node:fs";
import http from "node:http";
import https from "node:https";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";

const SITE = "https://luchit.app/", HOST = "luchit.app";
const UA = "Mozilla/5.0 (compatible; site-check/1.0)";
const CHROME = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const KNOWN = ["crawl", "ext", "routes", "headers", "browser", "speed", "psi", "km", "follow"];
const words = String(process.env.QUERIES || "").split(",").map(s => s.trim());
const asked = words.filter(s => KNOWN.includes(s)), LH_ONLY = words.filter(s => s.startsWith("lh:")).map(s => s.slice(3));   // lh:check/value/ = only that page in the speed part
const PARTS = new Set(asked.length ? asked : ["crawl", "ext", "routes", "headers", "browser"]);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const J = (k, o) => console.log("@@J " + JSON.stringify({ k, ...o }));
const LOCAL = process.env.LOCAL || "";
const T0 = Date.now(), mark = s => console.log(`-- ${s} (${Math.round((Date.now() - T0) / 1000)} s)`);
fs.mkdirSync("out", { recursive: true });

// ---------------------------------------------------------------- requests: raw (the size on the wire, redirects by hand), at most 4 at once
const agents = { "http:": new http.Agent({ keepAlive: true, maxSockets: 4 }), "https:": new https.Agent({ keepAlive: true, maxSockets: 4 }) };
let running = 0; const waiting = [];
const slot = () => running < 4 ? (running++, Promise.resolve()) : new Promise(r => waiting.push(r));
const free = () => { const n = waiting.shift(); if (n) n(); else running--; };
function once(url, { method = "GET", headers = {}, timeout = 25000, max = 15e6 } = {}) {
  return new Promise(resolve => {
    let u; try { u = new URL(url); } catch (e) { return resolve({ st: 0, err: "bad url", h: {}, buf: Buffer.alloc(0), wire: 0, ms: 0 }); }
    if (LOCAL && u.hostname === HOST) { u.protocol = "http:"; u.hostname = "127.0.0.1"; u.port = LOCAL; }   // a dry run against a local copy of the build
    const t0 = Date.now(), mod = u.protocol === "http:" ? http : https;
    const fail = e => resolve({ st: 0, err: String(e.code || e.message).slice(0, 80), h: {}, buf: Buffer.alloc(0), wire: 0, ms: Date.now() - t0 });
    let r;
    try {
      r = mod.request(u, { method, agent: agents[u.protocol], headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.8", "accept-encoding": "gzip, br", "accept-language": "he-IL,he;q=0.9,en;q=0.5", ...headers } }, res => {
        const chunks = []; let n = 0; const first = Date.now() - t0;
        res.on("data", c => { n += c.length; if (n <= max) chunks.push(c); });
        res.on("end", () => resolve({ st: res.statusCode, h: res.headers, wire: n, ttfb: first, ms: Date.now() - t0, buf: Buffer.concat(chunks) }));
        res.on("error", fail);
      });
    } catch (e) { return fail(e); }
    r.setTimeout(timeout, () => r.destroy(new Error("timeout")));
    r.on("error", fail); r.end();
  });
}
async function req(url, opt) { await slot(); try { await sleep(40); return await once(url, opt); } finally { free(); } }
function text(r) {
  try {
    const e = String(r.h["content-encoding"] || "");
    const b = e === "gzip" ? zlib.gunzipSync(r.buf) : e === "br" ? zlib.brotliDecompressSync(r.buf) : e === "deflate" ? zlib.inflateSync(r.buf) : r.buf;
    r.plain = b.length; return b;
  } catch { return r.buf; }
}
async function follow(url, opt = {}, limit = 8) {
  const hops = []; let cur = url;
  for (let i = 0; i <= limit; i++) {
    const r = await req(cur, opt), loc = r.h.location;
    if (r.st >= 300 && r.st < 400 && loc) { let next; try { next = new URL(Buffer.from(loc, "latin1").toString("utf8"), cur).href; } catch { return { ...r, url: cur, hops, err: "bad location " + loc.slice(0, 80) }; } hops.push({ st: r.st, to: next }); cur = next; continue; }
    return { ...r, url: cur, hops };
  }
  return { st: 0, err: "too many redirects", url: cur, hops, h: {}, buf: Buffer.alloc(0), wire: 0, ms: 0 };
}

// ---------------------------------------------------------------- html
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0" };
const unent = s => String(s).replace(/&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));/gi, (m, x, d, n) => x ? String.fromCodePoint(parseInt(x, 16)) : d ? String.fromCodePoint(+d) : ENT[n.toLowerCase()] ?? m);
const TAG = /<([a-zA-Z][\w:-]*)((?:\s+[^\s=>\/"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'>]+))?)*)\s*\/?>/g;
const ATTR = /([^\s=>\/"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+)))?/g;
const attrs = s => { const o = {}; for (const m of s.matchAll(ATTR)) { const k = m[1].toLowerCase(); if (!(k in o)) o[k] = unent(m[2] ?? m[3] ?? m[4] ?? ""); } return o; };
const cssUrls = s => [...s.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)"']+))\s*\)/g)].map(m => (m[1] ?? m[2] ?? m[3]).trim()).filter(u => u && !/^data:|^#/.test(u));
function parse(html, base) {
  const p = { links: [], ids: new Set(), h1: [], heads: [], og: {}, meta: {}, title: null, titles: 0, canon: [], robots: "", lang: "", dir: "", ld: [], ldBad: 0, imgsNoAlt: 0, scripts: 0 };
  const add = (u, kind, label) => { if (u === undefined || u === null) return; p.links.push({ u: String(u).trim(), kind, ...(label ? { label } : {}) }); };
  let h = html.replace(/<!--[\s\S]*?-->/g, "");
  const inline = [];
  h = h.replace(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi, (m, a, body) => { const at = attrs(a); p.scripts++; if (at.src) add(at.src, "script"); if (/ld\+json/i.test(at.type || "")) { try { p.ld.push(JSON.parse(body)); } catch { p.ldBad++; } } else if (body.trim()) inline.push(body); return " "; });
  h = h.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, body) => { for (const u of cssUrls(body)) add(u, "css"); return " "; });
  p.titles = (h.match(/<title\b/gi) || []).length;
  p.title = unent((h.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] ?? "").replace(/\s+/g, " ").trim();
  for (const m of h.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)) p.h1.push(unent(m[1].replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim());
  for (const m of h.matchAll(TAG)) {
    const t = m[1].toLowerCase(), a = attrs(m[2] || "");
    if (a.id) p.ids.add(a.id); if (t === "a" && a.name) p.ids.add(a.name);
    if (a.style) for (const u of cssUrls(a.style)) add(u, "css");
    if (t === "html") { p.lang = a.lang || ""; p.dir = a.dir || ""; }
    else if (t === "base") p.base = a.href;
    else if (t === "a" || t === "area") add(a.href, "a");
    else if (t === "link") { if (/canonical/i.test(a.rel || "")) p.canon.push(a.href || ""); else add(a.href, "link:" + (a.rel || "").toLowerCase()); }
    else if (t === "img") { add(a.src, "img"); if (!("alt" in a)) p.imgsNoAlt++; for (const x of (a.srcset || "").split(",")) if (x.trim()) add(x.trim().split(/\s+/)[0], "img"); }
    else if (t === "source") { add(a.src, "media"); for (const x of (a.srcset || "").split(",")) if (x.trim()) add(x.trim().split(/\s+/)[0], "img"); }
    else if (t === "video" || t === "audio" || t === "iframe" || t === "embed") { add(a.src, t); add(a.poster, "img"); }
    else if (t === "form") add(a.action, "form");
    else if (t === "meta") {
      const k = (a.property || a.name || "").toLowerCase(), v = a.content || "";
      if (/^og:|^twitter:|^article:/.test(k)) { if (!(k in p.og)) p.og[k] = v; if (/^(og:image|og:image:url|og:image:secure_url|twitter:image|og:video)$/.test(k)) add(v, "og-image"); if (k === "og:url") add(v, "og-url"); }
      else if (k === "robots") p.robots = v; else if (k) p.meta[k] = v;
      if (/refresh/i.test(a["http-equiv"] || "")) { p.refresh = v; const u = (v.match(/url=(.+)$/i) || [])[1]; if (u) add(u.trim().replace(/^['"]|['"]$/g, ""), "refresh"); }
    }
  }
  const walk = (x, key) => { if (Array.isArray(x)) x.forEach(y => walk(y, key)); else if (x && typeof x === "object") for (const [k, v] of Object.entries(x)) walk(v, k); else if (typeof x === "string" && /^https?:\/\//.test(x) && key !== "@context") add(x, key === "image" || key === "logo" || key === "contentUrl" || key === "thumbnailUrl" ? "ld-image" : key === "@id" ? "ld-id" : "ld"); };
  p.ld.forEach(x => walk(x, ""));
  p.inline = inline;
  // what a visitor or a search engine reads
  const body = (h.match(/<body\b[^>]*>([\s\S]*)<\/body>/i) || [, h])[1].replace(/<(?:template|noscript|svg)\b[\s\S]*?<\/(?:template|noscript|svg)>/gi, " ");
  p.text = unent(body.replace(/<(?:br|\/p|\/li|\/tr|\/h\d|\/div|\/td|\/th|\/section|\/summary|\/dt|\/dd)\b[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ")).replace(/[ \t\u00a0]+/g, " ").replace(/ *\n[ \n]*/g, "\n").trim();
  p.closed = /<\/html>\s*$/i.test(html);
  return p;
}
// absolute addresses in script text; "https://x/" + encodeURI("...") is put together as the page does
function scriptUrls(js) {
  const s = new Set();
  const lit = js.replace(/(["'`])(https?:\/\/[^"'`\s]+)\1\s*\+\s*encodeURI\((["'`])([^"'`]+)\3\)(?:\s*\+\s*(["'`])([^"'`]*)\5)?/g, (m, q, a, q2, b, q3, c) => { try { s.add(a + encodeURI(JSON.parse('"' + b + '"')) + (c || "")); } catch {} return ""; });
  for (const m of lit.matchAll(/https?:\/\/[^\s"'`<>\\)]+/g)) s.add(m[0].replace(/[;,.]+$/, ""));
  return [...s].filter(u => !/\$\{?|w3\.org\/|schema\.org/.test(u));
}
const relFiles = js => [...new Set([...js.matchAll(/["'`]((?:\.?\/)?[a-z0-9_.-]+(?:\/[\w.-]+)*\.(?:js|json|png|jpe?g|webp|svg|woff2|css|pdf|html|bin|wasm|txt))["'`?]/gi)].map(m => m[1]))].filter(f => !/^(?:meta|service)\.(?:json|bin)$/.test(f));   // meta.json hangs on the catalogue's address; service.* only the app carries
const imgSize = b => {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { t: "png", w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) { let i = 2; while (i + 9 < b.length) { if (b[i] !== 0xff) { i++; continue; } const m = b[i + 1]; if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { t: "jpg", w: b.readUInt16BE(i + 7), h: b.readUInt16BE(i + 5) }; i += 2 + b.readUInt16BE(i + 2); } return { t: "jpg" }; }
  if (b.slice(0, 4).toString("latin1") === "wOF2") return { t: "woff2" };
  if (b.slice(0, 4).toString("latin1") === "RIFF") return { t: "webp" };
  return { t: "?" };
};
const H = r => { const o = {}; for (const k of ["content-type", "cache-control", "cf-cache-status", "age", "content-encoding", "etag", "last-modified", "expires", "vary", "strict-transport-security", "x-content-type-options", "referrer-policy", "content-security-policy", "content-security-policy-report-only", "x-frame-options", "x-robots-tag", "x-luchit-version", "access-control-allow-origin", "server", "location", "content-length"]) if (r.h[k] !== undefined) o[k] = String(r.h[k]).slice(0, k.startsWith("content-security") ? 700 : 160); return o; };
const internal = u => { try { const x = new URL(u); return x.hostname === HOST || x.hostname === "www." + HOST; } catch { return false; } };

// ---------------------------------------------------------------- the served commit and its files (to compare a served page with its source)
const pub = {};
async function served() {
  const r = await req(SITE + "build.txt?nc=" + Date.now()), sha = text(r).toString("utf8").trim();
  pub.build = /^[0-9a-f]{40}$/.test(sha) ? sha : "";
  const m = await once("https://api.github.com/repos/ddsabag/vehicle-app/commits/main", { headers: { accept: "application/vnd.github+json", "accept-encoding": "identity" } });
  try { const j = JSON.parse(m.buf.toString("utf8")); pub.main = j.sha; pub.mainAt = j.commit.committer.date; } catch { pub.main = ""; }
  J("build", { st: r.st, build: pub.build || sha.slice(0, 60), main: pub.main, mainAt: pub.mainAt, same: pub.build === pub.main, now: new Date().toISOString(), h: H(r) });
  if (pub.build) try {
    execFileSync("git", ["fetch", "-q", "--depth=1", "origin", pub.build], { stdio: "pipe" });
    fs.mkdirSync("/tmp/src2412", { recursive: true });
    execFileSync("bash", ["-c", `git archive ${pub.build} | tar -x -C /tmp/src2412`], { stdio: "pipe" });
    pub.src = "/tmp/src2412";
  } catch (e) { console.log("source of the served commit not read:", String(e.message).slice(0, 120)); }
}
const srcFile = u => { if (!pub.src) return null; const x = new URL(u); let p = decodeURIComponent(x.pathname).slice(1); if (p === "" || p.endsWith("/")) p += "index.html"; const f = path.join(pub.src, p); return fs.existsSync(f) && fs.statSync(f).isFile() ? f : null; };

// ---------------------------------------------------------------- 1. crawl
const pages = new Map(), res = new Map(), ext = new Map();
const norm = u => { const x = new URL(u); x.hash = ""; return x.href; };
function note(map, u, kind, from) { const e = map.get(u) || { u, kinds: {}, from: [], n: 0 }; e.kinds[kind] = (e.kinds[kind] || 0) + 1; e.n++; if (e.from.length < 4 && !e.from.includes(from)) e.from.push(from); map.set(u, e); return e; }
async function crawl() {
  const sm = await req(SITE + "sitemap.xml"), xml = text(sm).toString("utf8");
  const locs = [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>\s*(?:<lastmod>([^<]*)<\/lastmod>)?/g)].map(m => ({ u: unent(m[1]), lm: m[2] || "" }));
  const inMap = new Set(locs.map(l => l.u));
  J("sitemap", { st: sm.st, urls: locs.length, unique: inMap.size, noLastmod: locs.filter(l => !l.lm).length, h: H(sm) });
  const queue = [], seen = new Set(), depth = new Map([[SITE, 0]]), fragments = [], mails = new Set(), mixed = [];
  const push = (u, kind, from) => { const n = norm(u); note(res, n, kind, from); if (!seen.has(n)) { seen.add(n); queue.push(n); } };
  const take = (raw, kind, base, from) => {
    if (!raw || /^(data:|javascript:|blob:|about:|#$)/i.test(raw)) return;
    if (/^(mailto|tel|sms|geo|intent|whatsapp):/i.test(raw)) { mails.add(raw.split("?")[0]); return; }
    let u; try { u = new URL(raw, base); } catch { J("badurl", { raw: raw.slice(0, 200), kind, from }); return; }
    if (u.protocol === "http:" && kind !== "ld-id") mixed.push({ u: u.href.slice(0, 200), kind, from });
    if (internal(u.href)) { if (u.hash && u.hash !== "#" && (kind === "a" || kind === "js")) fragments.push({ page: norm(u.href), id: decodeURIComponent(u.hash.slice(1)), from }); if (kind === "ld-id") return; push(u.href, kind, from); }
    else if (/^https?:$/.test(u.protocol)) note(ext, u.href, kind, from);
  };
  push(SITE, "seed", "seed");
  for (const l of locs) push(l.u, "sitemap", "sitemap.xml");
  for (const f of ["robots.txt", "manifest.json", "sw.js", "llms.txt", "build.txt", ".well-known/assetlinks.json", "magazine/posts.json", "magazine/feed.json", "models.json", "modelstats.json", "market.json", "settlements.json", "fuel.json", "trim-fix.json", "model-answers.json", "experiments.json"]) push(SITE + f, "file", "seed");
  const get = async u => {
    const r = await follow(u), buf = text(r), ct = String(r.h["content-type"] || ""), e = res.get(u);
    Object.assign(e, { st: r.st, err: r.err, final: r.url === u ? undefined : r.url, hops: r.hops.length ? r.hops : undefined, ct, wire: r.wire, plain: buf.length, ms: r.ms, cc: r.h["cache-control"], cf: r.h["cf-cache-status"] });
    if (/image|font|octet/.test(ct) || /\.(png|jpe?g|webp|woff2)$/.test(new URL(u).pathname)) Object.assign(e, { img: imgSize(buf) });
    if (r.st !== 200) return;
    const src = srcFile(r.url);
    if (src && !/^(index\.html|build\.txt)$/.test(path.relative(pub.src, src))) { const a = fs.readFileSync(src); e.same = a.equals(buf); if (!e.same) { const s = a.toString("utf8"), t = buf.toString("utf8"); let i = 0; while (i < s.length && s[i] === t[i]) i++; e.diff = { at: i, src: s.slice(Math.max(0, i - 20), i + 80), live: t.slice(Math.max(0, i - 20), i + 80), srcLen: s.length, liveLen: t.length }; } }
    if (/text\/html/.test(ct)) {
      const html = buf.toString("utf8"), p = parse(html, r.url), base = p.base ? new URL(p.base, r.url).href : r.url;
      pages.set(u, { u, final: r.url, p, h: r.h, wire: r.wire, plain: buf.length, ms: r.ms });
      for (const l of p.links) take(l.u, l.kind, base, u);
      for (const js of p.inline) { for (const x of scriptUrls(js)) take(x, "js", base, u); for (const f of relFiles(js)) take(f, "js-file", base, u); }
    } else if (/javascript/.test(ct) && /\/(app\.[0-9a-f]+|sw|lib\/cfb)\.?/.test(new URL(u).pathname)) {
      const js = buf.toString("utf8"), isApp = /\/app\.[0-9a-f]{10}\.js$/.test(u);
      if (isApp) { pub.app = u; J("appjs", { u, hashOk: crypto.createHash("sha256").update(buf).digest("hex").slice(0, 10) === u.match(/app\.([0-9a-f]{10})/)[1], plain: buf.length, wire: r.wire }); }
      for (const x of scriptUrls(js)) take(x, "js", SITE, u);
      for (const f of relFiles(js)) take(f, "js-file", SITE, u);
    } else if (/json/.test(ct) || /\.json$/.test(u)) {
      let j = null; try { j = JSON.parse(buf.toString("utf8")); } catch (x) { e.jsonBad = String(x.message).slice(0, 80); }
      if (/manifest\.json$/.test(u) && j) { for (const i of j.icons || []) take(i.src, "manifest-icon", u, u); take(j.start_url, "manifest", u, u); for (const s of j.screenshots || []) take(s.src, "manifest-icon", u, u); for (const s of j.shortcuts || []) take(s.url, "manifest", u, u); for (const a of j.related_applications || []) take(a.url, "manifest", u, u); }
      else if (/(posts|feed|settlements|launches|images-ledger|fuel)\.json$/.test(u) && j) { const walk = x => { if (Array.isArray(x)) x.forEach(walk); else if (x && typeof x === "object") Object.values(x).forEach(walk); else if (typeof x === "string" && /^https?:\/\//.test(x)) take(x, "json", u, u); }; walk(j); if (/posts\.json$/.test(u) && Array.isArray(j)) for (const q of j) if (q.slug) { take(`${SITE}magazine/${q.slug}/`, "app-magazine", SITE, u); take(`${SITE}magazine/${q.slug}/photo-480.jpg`, "app-magazine", SITE, u); } }
    } else if (/llms\.txt$/.test(u)) for (const m of buf.toString("utf8").matchAll(/\((https?:\/\/[^)\s]+)\)/g)) take(m[1], "llms", SITE, u);
    if (/\/sw\.js$/.test(u)) { const m = buf.toString("utf8").match(/PRECACHE = (\[[^\]]*\])/); if (m) try { for (const f of JSON.parse(m[1])) take(f, "precache", SITE, u); } catch {} const v = buf.toString("utf8").match(/SHELL = "([^"]+)"/); J("sw", { shell: v && v[1], cc: r.h["cache-control"], cf: r.h["cf-cache-status"], age: r.h.age }); }
  };
  // workers over the queue: at most 4 at a time
  let active = 0, idle; const done = new Promise(r => { idle = r; });
  const pump = () => { while (active < 4 && queue.length) { const u = queue.shift(); active++; get(u).catch(e => { const x = res.get(u); x.st = 0; x.err = "script: " + String(e.message).slice(0, 100); }).finally(() => { active--; pump(); }); } if (!active && !queue.length) idle(); };
  pump(); await done;
  mark(`crawled ${res.size} internal addresses, ${pages.size} html`);
  // the same again for whatever did not answer 200 directly
  const bad = [...res.values()].filter(e => e.st !== 200);
  if (bad.length) await sleep(15000);
  for (const e of bad) { const r = await follow(e.u); e.again = { st: r.st, err: r.err, hops: r.hops.length }; }
  // depth from the home page, by <a> only
  const out = new Map(); for (const [u, pg] of pages) out.set(u, new Set(pg.p.links.filter(l => l.kind === "a").map(l => { try { return norm(new URL(l.u, pg.final).href); } catch { return null; } }).filter(x => x && internal(x))));
  const q = [SITE]; while (q.length) { const u = q.shift(); for (const v of out.get(u) || []) if (!depth.has(v)) { depth.set(v, depth.get(u) + 1); q.push(v); } }
  const inbound = new Map(); for (const [u, s] of out) for (const v of s) if (v !== u) inbound.set(v, (inbound.get(v) || 0) + 1);
  // print
  for (const e of res.values()) {
    const pg = pages.get(e.u), o = { u: e.u, st: e.st, ct: e.ct, n: e.n, kinds: e.kinds, wire: e.wire, plain: e.plain, ms: e.ms, cc: e.cc, cf: e.cf };
    if (e.err) o.err = e.err; if (e.hops) o.hops = e.hops; if (e.again) o.again = e.again; if (e.img) o.img = e.img; if (e.jsonBad) o.jsonBad = e.jsonBad; if (e.same === false) o.diff = e.diff; if (e.same) o.same = 1;
    if (e.st !== 200 || e.hops) o.from = e.from;
    if (!pg) { J("res", o); continue; }
    const p = pg.p, og = p.og, dup = (p.text.match(/\S+/g) || []).length;
    J("page", { ...o, title: p.title, titles: p.titles, desc: p.meta.description, canon: p.canon, robots: p.robots || undefined, h1: p.h1, lang: p.lang, dir: p.dir, vp: !!p.meta.viewport, og: { t: og["og:title"], d: og["og:description"], u: og["og:url"], i: og["og:image"], w: og["og:image:width"], h: og["og:image:height"], ty: og["og:type"], tc: og["twitter:card"], tt: og["twitter:title"], ti: og["twitter:image"] }, words: dup, ld: p.ld.flatMap(x => x["@graph"] || [x]).map(x => [].concat(x["@type"]).join("+")), ldBad: p.ldBad || undefined, noAlt: p.imgsNoAlt || undefined, closed: p.closed, inMap: inMap.has(e.u), depth: depth.get(e.u), inb: inbound.get(e.u) || 0, refresh: p.refresh });
    const odd = oddities(p); for (const x of odd) J("odd", { u: e.u, ...x });
  }
  // links to a place inside a page: the place must be there
  const fr = new Map(); for (const f of fragments) { const k = f.page + "#" + f.id, x = fr.get(k) || { page: f.page, id: f.id, n: 0, from: [] }; x.n++; if (x.from.length < 3 && !x.from.includes(f.from)) x.from.push(f.from); fr.set(k, x); }
  for (const x of fr.values()) { const pg = pages.get(x.page); J("frag", { ...x, ok: pg ? pg.p.ids.has(x.id) : null }); }
  J("mails", { list: [...mails] });
  for (const m of mixed.slice(0, 60)) J("http-link", m);
  J("notlinked", { list: locs.filter(l => !inbound.get(l.u) && l.u !== SITE).map(l => l.u) });
  J("sum", { internal: res.size, html: pages.size, notOk: bad.length, redirected: [...res.values()].filter(e => e.hops).length, external: ext.size, fragments: fr.size, sameAsSource: [...res.values()].filter(e => e.same).length, differ: [...res.values()].filter(e => e.same === false).length });
}
// text a visitor should never see
function oddities(p) {
  const out = [], t = p.text, ctx = i => t.slice(Math.max(0, i - 40), i + 50).replace(/\n/g, " ⏎ ");
  const RULES = [["code word", /(?<![\w./-])(undefined|NaN|null|Infinity|true|false)(?![\w./-])/g], ["object", /\[object/g], ["template", /\$\{|\{\{|\}\}|%s\b|<%|__[A-Z]+__/g], ["mojibake", /\ufffd|Ã.|â€|×[\u0090-\u00aa]/g], ["entity", /&(?:amp|lt|gt|quot|nbsp|#\d+);/g],
    ["bad date", /(?<![\d.\/])(?:(?:0?0|3[2-9]|[4-9]\d)[.\/]\d{1,2}[.\/](?:19|20)?\d\d|\d{1,2}[.\/](?:0?0|1[3-9]|[2-9]\d)[.\/](?:19|20)\d\d)(?![\d.\/])/g], ["iso date", /(?<!\d)(?:19|20)\d\d-\d\d-\d\d(?!\d)/g], ["empty brackets", /\(\s*\)|\[\s*\]/g], ["double mark", /,\s*,|\.\s\.|;;|: ?[.,]/g], ["over 100%", /(?<![\d.,])(?:1[0-9][1-9]|[2-9]\d\d|\d{4,})(?:\.\d+)?%/g], ["minus", /(?<![\d\u05d0-\u05ea\w])-\d+(?:\.\d+)?%?/g],
    ["year", /(?<![\d.,\/-])(?:1[0-8]\d\d|19[0-7]\d|202[89]|20[3-9]\d|2[1-9]\d\d)(?![\d.,\/%-]|\s?(?:ק|₪|רכב|יח|kg|cc|סמ))/g]];
  for (const [kind, re] of RULES) { const all = [...t.matchAll(re)]; if (all.length) out.push({ kind, n: all.length, eg: all.slice(0, 3).map(m => ctx(m.index)) }); }
  return out;
}

// ---------------------------------------------------------------- 1b. external links: a status only; a site that blocks bots is "unknown"
async function external() {
  let list = [...ext.values()];
  if (!list.length) { console.log("external: needs the crawl part"); return; }
  const family = u => /^https:\/\/wa\.me\/\?text=/.test(u) ? "wa" : /facebook\.com\/sharer/.test(u) ? "sharer" : null, one = new Set();
  list = list.filter(e => { const f = family(e.u); if (!f) return true; if (one.has(f)) return false; one.add(f); return true; });
  const byHost = new Map(); for (const e of list) { const h = new URL(e.u).hostname; (byHost.get(h) || byHost.set(h, []).get(h)).push(e); }
  await Promise.all([...byHost.values()].map(async group => { for (const e of group) { const r = await follow(e.u, { headers: { "user-agent": UA }, timeout: 20000, max: 3e6 }); Object.assign(e, { st: r.st, err: r.err, final: r.url, hops: r.hops.length }); if (!(r.st >= 200 && r.st <= 206)) { await sleep(1500); const r2 = await follow(e.u, { headers: { "user-agent": CHROME }, timeout: 25000, max: 3e6 }); Object.assign(e, { st2: r2.st, err2: r2.err, final2: r2.url }); } else { const t = text(r).toString("utf8"); e.title = unent((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim().slice(0, 90); } await sleep(400); } }));
  const left = list.filter(e => !(e.st >= 200 && e.st <= 206) && !(e.st2 >= 200 && e.st2 <= 206) && !/raw\.githubusercontent|cdn\.jsdelivr\.net\/npm\/(tesseract|@tess)|data\.gov\.il\/api/.test(e.u));
  mark(`external: ${list.length} addresses asked, ${left.length} go to a real browser`);
  if (left.length) try {
    const { chromium } = await import("playwright"); const b = await chromium.launch();
    const work = [...left]; const ctxs = await Promise.all([0, 1, 2].map(() => b.newContext({ locale: "he-IL", viewport: { width: 1280, height: 800 } })));
    await Promise.all(ctxs.map(async c => { while (work.length) { const e = work.shift(), pg = await c.newPage(); try { const r = await pg.goto(e.u, { waitUntil: "domcontentloaded", timeout: 30000 }); await pg.waitForTimeout(1500); e.br = { st: r ? r.status() : 0, url: pg.url(), title: (await pg.title()).slice(0, 90) }; } catch (x) { e.br = { st: 0, err: String(x.message).split("\n")[0].slice(0, 110) }; } await pg.close(); } }));
    await b.close();
  } catch (e) { console.log("browser for external links failed:", String(e.message).slice(0, 120)); }
  for (const e of list) J("ext", { u: e.u, st: e.st, err: e.err, final: e.final !== e.u ? e.final : undefined, hops: e.hops || undefined, title: e.title, st2: e.st2, err2: e.err2, final2: e.final2 !== e.u ? e.final2 : undefined, br: e.br, n: e.n, kinds: e.kinds, from: e.from });
}

// ---------------------------------------------------------------- 2. special routes
const WA = "WhatsApp/2.23.20.0 A", FB = "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)";
async function routes() {
  const line = async (name, url, opt = {}) => { const r = await follow(url, opt), t = text(r).toString("utf8"); const o = { name, url, st: r.st, err: r.err, hops: r.hops, final: r.url, ct: r.h["content-type"], cc: r.h["cache-control"], cf: r.h["cf-cache-status"], len: t.length }; if (/html/.test(o.ct || "")) o.title = unent((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim(); return { o, t, r }; };
  const put = async (name, url, opt) => { const { o } = await line(name, url, opt); J("route", o); return o; };
  // schemes and the www name, with a path and a query kept
  for (const u of ["http://luchit.app/", "http://www.luchit.app/", "https://www.luchit.app/", "http://luchit.app/check/value/?utm_source=x", "https://www.luchit.app/check/value/?utm_source=x", "http://www.luchit.app/magazine/?a=1", "https://www.luchit.app/no-such-page-2412"]) await put("scheme/www", u);
  // a folder without its last slash, index.html, letter case, double slash
  for (const u of ["check/value", "model", "magazine", "magazine/fuel-2026", "model/corolla-413", "brand/toyota", "business", "privacy", "privacy.html", "privacy/", "terms", "accessibility", "guide/buy-used-car", "guide/", "guide", "brand/", "brand", "embed/box", "embed/", "index.html", "check/index.html", "Check/Value/", "check//value/", "model/?utm_source=x", "favicon.ico", "favicon.png", "apple-touch-icon-precomposed.png", "apple-touch-icon-120x120.png", "ads.txt", "security.txt", ".well-known/security.txt", ".well-known/apple-app-site-association", "feed.xml", "rss.xml", "magazine/feed.xml", "sitemap_index.xml", "sitemap.txt", "llms-full.txt", "opensearch.xml", "browserconfig.xml", "15076411c15c23d64d4b74b8eef838ff.txt", "selftest", "docs/magazine-writing-rules.md", "email/newsletter.html", "email/build.py", "README.md", "ui-contract.json", "worker/og/worker.js", "service.json", "service.bin"]) await put("path", SITE + u);
  // a path that is not there
  for (const u of ["no-such-page-2412", "no-such-page-2412/", "model/no-such-model-0/", "magazine/no-such-article/", "check/nothing/", "brand/nothing/", "app.0000000000.js", "no-such.png", "no-such.json", "go", "go/"]) { const { o, t } = await line("missing", SITE + u); if (/html/.test(o.ct || "")) { const p = parse(t, SITE + u); Object.assign(o, { robots: p.robots, h1: p.h1, links: [...new Set(p.links.filter(l => l.kind === "a").map(l => l.u))].length, words: (p.text.match(/\S+/g) || []).length, relative: p.links.filter(l => !/^(https?:|\/|#|mailto:|data:)/.test(l.u)).map(l => l.u).slice(0, 5) }); } J("route", o); }
  // campaign links: every code of the preview Worker (luchit-og, goLink), read from the served commit's source
  const og = fs.readFileSync((pub.src || ".") + "/worker/og/worker.js", "utf8"), GO = new Function("return " + og.match(/const GO = (\{[\s\S]*?\n\});/)[1])();
  const api = fs.readFileSync((pub.src || ".") + "/worker/api/worker.js", "utf8"); J("gosrc", { codes: Object.keys(GO), inApiWorker: /["'`]\/go/.test(api) });
  const go = async (name, p, want) => { const r = await req(SITE + p), loc = r.h.location || ""; let q = {}; try { q = Object.fromEntries(new URL(loc).searchParams); } catch {} const ok = r.st === 302 && loc === want; J("go", { name, p, st: r.st, loc, ok, want: ok ? undefined : want, q, cc: r.h["cache-control"], v: !!r.h["x-luchit-version"] }); return loc; };
  const w = (g, c) => `${SITE}?utm_source=${g[0]}&utm_medium=${g[1]}&utm_campaign=${c || g[2]}`;
  for (const [code, g] of Object.entries(GO)) { await go("code", "go/" + code, w(g)); await go("topic", `go/${code}?c=Spring_26-test`, w(g, "spring_26test")); }
  for (const [n, p, want] of [["slash", "go/fb/", w(GO.fb)], ["caps", "go/FB", w(GO.fb)], ["dot after", "go/fb.", w(GO.fb)], ["bracket after", "go/fb)", w(GO.fb)], ["ig bio", "go/ig?c=ig_bio", w(GO.ig, "ig_bio")], ["fb adds fbclid", "go/fb?c=post&fbclid=abc", w(GO.fb, "post")], ["unknown", "go/zzz", SITE], ["none", "go", SITE], ["none/", "go/", SITE], ["two parts", "go/fb/extra", "?"], ["constructor", "go/constructor", SITE]]) await go(n, p, want);
  { const r = await follow(SITE + "go/ig?c=ig_bio"); J("route", { name: "go followed", url: SITE + "go/ig?c=ig_bio", st: r.st, hops: r.hops, final: r.url }); }
  // what a messaging app reads from a shared link
  const share = async (name, u, ua, uaName) => { const r = await follow(u, { headers: { "user-agent": ua } }), t = text(r).toString("utf8"), p = parse(t, r.url), g = p.og; const im = g["og:image"] ? await follow(g["og:image"], { headers: { "user-agent": ua } }) : null, b = im ? text(im) : null;
    J("share", { name, ua: uaName, url: u, st: r.st, t: g["og:title"], d: g["og:description"], ou: g["og:url"], ty: g["og:type"], tt: g["twitter:title"], alt: g["og:image:alt"], i: g["og:image"], iw: g["og:image:width"], ih: g["og:image:height"], ist: im && im.st, ict: im && im.h["content-type"], ib: im && im.wire, size: b && imgSize(b), v: !!r.h["x-luchit-version"], canon: p.canon[0] }); };
  const enc = o => Buffer.from(JSON.stringify(o)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  const CMP = enc([{ m: ["413", "0", "2020", "", "COROLLA", "טויוטה יפן", "ZWE211L", "P"] }, { m: ["885", "0", "2020", "", "PICANTO", "קיה קוריאה", "JA51", "P"] }]);
  for (const [ua, n] of [[WA, "WhatsApp"], [FB, "Facebook"]]) {
    await share("sample car", SITE + "?plate=7654321&s=link", ua, n);
    await share("compare, empty items", SITE + "?cmp=W3t9LHt9XQ", ua, n);
    await share("compare, two models", SITE + "?cmp=" + CMP, ua, n);
    await share("compare=, two model tokens", SITE + "?compare=m413.0.2020,m885.0.2020", ua, n);
    await share("home", SITE, ua, n);
    await share("home from a share", SITE + "?s=text", ua, n);
    await share("model page", SITE + "model/corolla-413/", ua, n);
    await share("brand page", SITE + "brand/toyota/", ua, n);
    await share("article", SITE + "magazine/recalls-2026-12/", ua, n);
    await share("magazine", SITE + "magazine/", ua, n);
    await share("check page", SITE + "check/value/", ua, n);
    await share("guide", SITE + "guide/buy-used-car/", ua, n);
  }
  // a sample number that is looked up at the ministry: only whether a car was named is printed, never the text
  { const r = await follow(SITE + "?plate=4444444&s=link&v=2412", { headers: { "user-agent": WA } }), g = parse(text(r).toString("utf8"), SITE).og; J("share", { name: "a number no register should hold", ua: "WhatsApp", st: r.st, generic: g["og:title"] === "בדיקת רכב לפי מספר רישוי | לוחית", hasImage: !!g["og:image"] }); }
  // who may read the site: search engines, AI search and link previews (Cloudflare can refuse by name)
  for (const [n, ua] of Object.entries({ Googlebot: "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", bingbot: "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)", "OAI-SearchBot": "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)", "ChatGPT-User": "Mozilla/5.0 (compatible; ChatGPT-User/1.0; +https://openai.com/bot)", GPTBot: "Mozilla/5.0 (compatible; GPTBot/1.2; +https://openai.com/gptbot)", PerplexityBot: "Mozilla/5.0 (compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", ClaudeBot: "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)", "Claude-SearchBot": "Mozilla/5.0 (compatible; Claude-SearchBot/1.0)", Applebot: "Mozilla/5.0 (compatible; Applebot/0.1; +http://www.apple.com/go/applebot)", CCBot: "CCBot/2.0 (https://commoncrawl.org/faq/)", Twitterbot: "Twitterbot/1.0", TelegramBot: "TelegramBot (like TwitterBot)", LinkedInBot: "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)", Slackbot: "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)", curl: "curl/8.5.0" })) {
    const a = await req(SITE + "check/value/", { headers: { "user-agent": ua } }), b = await req(SITE + "robots.txt", { headers: { "user-agent": ua } }); J("ua", { n, page: a.st, robots: b.st, bytes: text(a).length, mitigated: a.h["cf-mitigated"] }); }
  // the API Worker's doors that only answer or redirect (nothing is sent or stored: a broken signature, the wrong method, no such path)
  for (const [p, want] of [["api/confirm?e=x&x=1&t=x", "/magazine/?subscribed=expired"], ["api/confirm-b2b?e=x&x=1&t=x", "/business/?updates=expired"], ["api/subscribe", 405], ["api/none", 404]]) { const r = await req(SITE + p); J("api", { p, st: r.st, loc: r.h.location, ok: typeof want === "number" ? r.st === want : r.st === 302 && String(r.h.location || "").endsWith(want), ct: r.h["content-type"], body: text(r).toString("utf8").slice(0, 80) }); }
  // small files, whole
  for (const f of ["robots.txt", "manifest.json", ".well-known/assetlinks.json", "build.txt", "15076411c15c23d64d4b74b8eef838ff.txt"]) { const r = await req(SITE + f), t = text(r).toString("utf8"), s = srcFile(SITE + f); J("file", { f, st: r.st, h: H(r), text: t.slice(0, 1400), sameAsSource: s ? fs.readFileSync(s, "utf8") === t : null }); }
  // HEAD and an OPTIONS-free look at the methods a checker uses
  for (const p of ["", "check/value/", "og.png", "sitemap.xml"]) { const r = await req(SITE + p, { method: "HEAD" }); J("head", { p, st: r.st, ct: r.h["content-type"], len: r.h["content-length"] }); }
}

// ---------------------------------------------------------------- 3. headers a visitor feels
async function headers() {
  const home = text(await req(SITE)).toString("utf8"), app = (home.match(/src="(\/app\.[0-9a-f]{10}\.js)"/) || [])[1] || "";
  const list = ["", "check/value/", "model/corolla-413/", "magazine/", "magazine/recalls-2026-12/", "404-2412-none", app.slice(1), "sw.js", "lib/cfb.js", "lib/jspdf.umd.min.js", "lib/qrcode.js", "lib/fonts/assistant-hebrew-400-normal.woff2", "models.json", "modelstats.json", "market.json", "settlements.json", "fuel.json", "trim-fix.json", "experiments.json", "magazine/posts.json", "manifest.json", "sitemap.xml", "robots.txt", "build.txt", ".well-known/assetlinks.json", "og.png", "icon-192.png", "icon-512.png", "magazine/recalls-2026-12/photo.jpg", "magazine/recalls-2026-12/og.png", "og-ok.png"].filter((x, i, a) => a.indexOf(x) === i);
  for (const p of list) {
    const u = SITE + p, a = await req(u), body = text(a), b = await req(u);
    const et = b.h.etag, lm = b.h["last-modified"];
    const c = et ? await req(u, { headers: { "if-none-match": et } }) : null, d = lm ? await req(u, { headers: { "if-modified-since": lm } }) : null;
    const z = await req(u, { headers: { "accept-encoding": "identity" } });
    J("hdr", { p: p || "/", st: a.st, h: H(a), wire: a.wire, plain: body.length, id: z.wire, ttfb: [a.ttfb, b.ttfb], cf: [a.h["cf-cache-status"], b.h["cf-cache-status"]], age: [a.h.age, b.h.age], inm: c && { st: c.st, wire: c.wire, cf: c.h["cf-cache-status"] }, ims: d && { st: d.st, wire: d.wire } });
  }
  // the same page through a Chrome that takes zstd, and through a plain gzip client
  for (const p of ["", app.slice(1), "models.json"]) for (const enc of ["zstd", "br", "gzip"]) { const r = await req(SITE + p, { headers: { "accept-encoding": enc } }); J("enc", { p: p || "/", ask: enc, got: r.h["content-encoding"] || "none", wire: r.wire }); }
  // certificate and protocol
  await new Promise(done => { const r = https.request(SITE, { method: "HEAD", agent: false }, x => { const s = x.socket, c = s.getPeerCertificate(); J("tls", { proto: s.getProtocol(), to: c.valid_to, issuer: c.issuer && c.issuer.O, names: c.subjectaltname, altSvc: x.headers["alt-svc"] }); x.resume(); x.on("end", done); }); r.on("error", e => { J("tls", { err: e.message }); done(); }); r.end(); });
}

// ---------------------------------------------------------------- the pages in a real browser: requests that fail, errors, mixed content, what an enforced CSP would block
async function browser() {
  const { chromium } = await import("playwright"); const b = await chromium.launch();
  const list = ["", "?plate=7654321", "#cars", "#alerts", "#faq", "?compare=m413.0.2020,m885.0.2020", "check/", "check/value/", "check/recall/", "check/settlements/", "check/license-fee/", "model/", "model/corolla-413/", "brand/toyota/", "magazine/", "magazine/#nl", "magazine/recalls-2026-12/", "magazine/fuel-2026/", "magazine/ownership-2026/", "guide/buy-used-car/", "business/", "business/#wl", "privacy.html", "terms/", "accessibility/", "embed/box/", "no-such-page-2412/", "model/i30-253/"];
  for (const p of list) {
    // a new visitor each time; nothing is counted (the site's own analytics switch) and no request to /api/ leaves the browser
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "he-IL", timezoneId: "Asia/Jerusalem", userAgent: CHROME, serviceWorkers: "allow" });
    await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} window.__csp = []; addEventListener("securitypolicyviolation", e => { window.__csp.push(`${e.effectiveDirective} ${String(e.blockedURI).slice(0, 90)}`); }); });
    if (LOCAL) await ctx.route("https://luchit.app/**", async r => { const u = new URL(r.request().url()), x = await fetch(`http://127.0.0.1:${LOCAL}${u.pathname}${u.search}`); await r.fulfill({ status: x.status, contentType: x.headers.get("content-type"), body: Buffer.from(await x.arrayBuffer()) }); });
    await ctx.route("**/api/**", r => new URL(r.request().url()).hostname === HOST ? r.abort() : r.continue());
    const pg = await ctx.newPage(), badReq = [], cons = [], errs = [], http = []; let n = 0, api = 0;
    pg.on("request", r => { n++; if (new URL(r.url()).pathname.startsWith("/api/") && new URL(r.url()).hostname === HOST) api++; if (r.url().startsWith("http://")) http.push(r.url().slice(0, 120)); });
    pg.on("response", r => { if (r.status() >= 400) badReq.push(`${r.status()} ${r.url().slice(0, 140)}`); });
    pg.on("requestfailed", r => { const u = r.url(); if (!/\/api\//.test(u)) badReq.push(`failed ${u.slice(0, 140)} ${(r.failure() || {}).errorText || ""}`); });
    pg.on("console", m => { if (m.type() === "error" || m.type() === "warning") cons.push(`${m.type()}: ${m.text().slice(0, 220)}`); });
    pg.on("pageerror", e => errs.push(String(e).slice(0, 200)));
    let st = 0, o = {};
    try {
      const r = await pg.goto(SITE + p, { waitUntil: "load", timeout: 45000 }); st = r ? r.status() : 0; await pg.waitForTimeout(3500);
      await pg.evaluate(async () => { for (let y = 0; y < document.documentElement.scrollHeight; y += 700) { scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); } scrollTo(0, 0); }); await pg.waitForTimeout(700);
      o = await pg.evaluate(() => ({ url: location.href, title: document.title, wide: document.documentElement.scrollWidth - innerWidth, brokenImg: [...document.images].filter(i => i.complete && !i.naturalWidth && i.getAttribute("src")).map(i => i.currentSrc || i.src).slice(0, 5), dupIds: (() => { const c = {}; document.querySelectorAll("[id]").forEach(e => { c[e.id] = (c[e.id] || 0) + 1; }); return Object.entries(c).filter(x => x[1] > 1).map(x => x[0]).slice(0, 8); })(), csp: [...new Set(window.__csp)].slice(0, 12), odd: (document.body.innerText.match(/(?<![\w./-])(undefined|NaN|\[object[^\]]*\])(?![\w./-])/g) || []).slice(0, 5), h1: [...document.querySelectorAll("h1")].filter(e => e.getClientRects().length).map(e => e.innerText.trim().slice(0, 60)), relLinks: [...document.querySelectorAll("a[href]")].map(a => a.href).filter(h => h.startsWith("https://luchit.app")).filter((x, i, a) => a.indexOf(x) === i).slice(0, 90) }));
    } catch (e) { errs.push("open: " + String(e.message).split("\n")[0].slice(0, 160)); }
    const more = (o.relLinks || []).filter(u => !res.has(u.replace(/#.*$/, ""))); delete o.relLinks;
    J("br", { p: p || "/", st, n, api, ...o, badReq: [...new Set(badReq)].slice(0, 12), errs: [...new Set(errs)].slice(0, 6), cons: [...new Set(cons)].filter(x => !/securitypolicy/.test(x)).slice(0, 8), http, newLinks: res.size ? more.slice(0, 40) : undefined });
    await ctx.close();
  }
  await b.close();
}

// ---------------------------------------------------------------- 4. speed: Lighthouse, as PageSpeed Insights runs it (simulated slow 4G, a mid phone), three times a page, the median
async function speed() {
  // in a folder of its own: a second "npm install --no-save" beside Playwright would remove it
  execFileSync("bash", ["-c", "mkdir -p /tmp/lh && cd /tmp/lh && npm init -y > /dev/null && npm install --no-audit --no-fund lighthouse@12.8.2 > install.txt 2>&1 || (tail -5 install.txt; exit 1)"], { stdio: "inherit" });
  const chromePath = ["/usr/bin/google-chrome-stable", "/usr/bin/google-chrome"].find(f => fs.existsSync(f)) || (await import("playwright")).chromium.executablePath();
  const list = LH_ONLY.length ? LH_ONLY.map(s => s === "home" ? "" : s) : ["", "check/value/", "model/corolla-413/", "magazine/", "magazine/recalls-2026-12/"];
  for (const p of list) {
    const runs = [];
    for (let i = 0; i < 3; i++) {
      const f = `/tmp/lh-${i}.json`;
      try {
        execFileSync("node", ["/tmp/lh/node_modules/lighthouse/cli/index.js", SITE + p, "--output=json", "--output-path=" + f, "--quiet", "--locale=iw", "--form-factor=mobile", "--only-categories=performance,seo,best-practices,accessibility", "--blocked-url-patterns=*luchit.app/api/*", "--blocked-url-patterns=*cloudflareinsights.com*", "--chrome-flags=--headless=new --no-sandbox"], { stdio: "pipe", timeout: 150000, env: { ...process.env, CHROME_PATH: chromePath } });
        runs.push(JSON.parse(fs.readFileSync(f, "utf8")));
      } catch (e) { console.log("lighthouse failed", p, String(e.message).slice(0, 200)); }
      await sleep(1500);
    }
    if (!runs.length) continue;
    const v = (r, id) => r.audits[id] && r.audits[id].numericValue, score = r => Math.round(r.categories.performance.score * 100);
    runs.sort((a, b) => score(a) - score(b)); const m = runs[Math.floor(runs.length / 2)];
    J("lh", { p: p || "/", scores: runs.map(score), cats: Object.fromEntries(Object.entries(m.categories).map(([k, c]) => [k, Math.round(c.score * 100)])), lcp: runs.map(r => Math.round(v(r, "largest-contentful-paint"))), fcp: runs.map(r => Math.round(v(r, "first-contentful-paint"))), tbt: runs.map(r => Math.round(v(r, "total-blocking-time"))), cls: runs.map(r => +(v(r, "cumulative-layout-shift") || 0).toFixed(3)), si: runs.map(r => Math.round(v(r, "speed-index"))), ttfb: Math.round(v(m, "server-response-time") || 0), bytes: v(m, "total-byte-weight"), lhv: m.lighthouseVersion, bench: m.environment && m.environment.benchmarkIndex });
    const opp = Object.values(m.audits).filter(a => a.score !== null && a.score < 0.95 && a.details && (a.metricSavings || a.details.overallSavingsMs || a.details.overallSavingsBytes)).map(a => ({ id: a.id, t: a.title, ms: Math.round(Math.max(0, ...Object.values(a.metricSavings || { x: a.details.overallSavingsMs || 0 }))), sav: a.metricSavings, kb: a.details.overallSavingsBytes ? Math.round(a.details.overallSavingsBytes / 1024) : undefined, dv: a.displayValue, items: (a.details.items || []).slice(0, 5).map(x => JSON.stringify(x).slice(0, 420)) })).sort((a, b) => b.ms - a.ms || (b.kb || 0) - (a.kb || 0));
    for (const o of opp.slice(0, 7)) J("lh-opp", { p: p || "/", ...o });
    const el = m.audits["largest-contentful-paint-element"] || m.audits["lcp-breakdown-insight"]; if (el && el.details) J("lh-lcp", { p: p || "/", d: JSON.stringify(el.details).slice(0, 1500) });
    const req = m.audits["network-requests"]; if (req) J("lh-net", { p: p || "/", n: req.details.items.length, top: [...req.details.items].sort((a, b) => (b.transferSize || 0) - (a.transferSize || 0)).slice(0, 9).map(x => [x.url.slice(0, 90), Math.round((x.transferSize || 0) / 1024), x.priority, Math.round(x.networkRequestTime || 0), Math.round(x.networkEndTime || 0)]) });
    for (const c of ["seo", "best-practices", "accessibility"]) { const bad = m.categories[c].auditRefs.map(r => m.audits[r.id]).filter(a => a && a.score !== null && a.score < 1 && a.scoreDisplayMode !== "informative" && a.scoreDisplayMode !== "notApplicable").map(a => ({ id: a.id, t: a.title, items: ((a.details || {}).items || []).slice(0, 3).map(x => JSON.stringify(x).slice(0, 260)) })); if (bad.length) J("lh-fail", { p: p || "/", c, bad }); }
  }
}

// ---------------------------------------------------------------- PageSpeed Insights without a key (a shared daily quota, often used up) and the icon Google shows
async function psi() {
  for (const p of ["", "check/value/", "model/corolla-413/", "magazine/", "magazine/recalls-2026-12/"]) {
    const r = await once("https://www.googleapis.com/pagespeedonline/v5/runPagespeed?strategy=mobile&locale=iw&category=PERFORMANCE&url=" + encodeURIComponent(SITE + p), { timeout: 120000, headers: { "accept-encoding": "identity" } });
    let j = {}; try { j = JSON.parse(r.buf.toString("utf8")); } catch {}
    if (r.st !== 200) { J("psi", { p: p || "/", st: r.st, err: r.err || (j.error && j.error.message || "").slice(0, 160) }); if (r.st === 429) break; continue; }
    const a = j.lighthouseResult.audits, f = x => x && x.metrics ? Object.fromEntries(Object.entries(x.metrics).map(([k, v]) => [k, [v.percentile, v.category]])) : null;
    J("psi", { p: p || "/", st: 200, score: Math.round(j.lighthouseResult.categories.performance.score * 100), lcp: Math.round(a["largest-contentful-paint"].numericValue), tbt: Math.round(a["total-blocking-time"].numericValue), cls: a["cumulative-layout-shift"].numericValue, fieldPage: f(j.loadingExperience), fieldPageId: j.loadingExperience && j.loadingExperience.id, fieldSite: f(j.originLoadingExperience) });
  }
  for (const [n, u] of [["google s2", "https://www.google.com/s2/favicons?domain=luchit.app&sz=64"], ["google v2", "https://t1.gstatic.com/faviconV2?client=SOCIAL&type=FAVICON&fallback_opts=TYPE,SIZE,URL&url=https://luchit.app&size=64"], ["duckduckgo", "https://icons.duckduckgo.com/ip3/luchit.app.ico"]]) { const r = await follow(u, { headers: { "accept-encoding": "identity" } }); J("icon", { n, st: r.st, ct: r.h["content-type"], len: r.wire, size: imgSize(r.buf), sha: crypto.createHash("sha1").update(r.buf).digest("hex").slice(0, 12) }); }
}

// ---------------------------------------------------------------- how many cars stand behind the "typical km" of an almost new model year (modelstats.mjs asks for 30 tested cars, not for a share):
// a sample of a cohort's cars is looked up in the test register in memory; only counts are printed, never a plate
async function km() {
  const api = async q => { for (let i = 0; i < 4; i++) { try { const r = await fetch("https://data.gov.il/api/3/action/datastore_search?" + new URLSearchParams(q), { signal: AbortSignal.timeout(60000) }); const j = await r.json(); if (j.success) return j.result.records; } catch {} await sleep(3000 * (i + 1)); } return null; };
  const key = s => String(s || "").trim().toUpperCase();
  for (const [cd, model, y] of [["1450", "ARRIZO 8 PHEV", 2025], ["1604", "JAECOO 7 PHEV", 2025], ["676", "OCTAVIA FL", 2025], ["481", "KONA HYBRID", 2025], ["413", "LAND CRUISER", 2025], ["672", "YARIS CROSS", 2025], ["672", "YARIS CROSS HSD", 2024], ["839", "COROLLA SDN HSD", 2024], ["672", "YARIS CROSS HSD", 2023], ["672", "YARIS CROSS HSD", 2022], ["839", "COROLLA HSD SDN", 2022]]) {
    const rows = await api({ resource_id: "053cea08-09bc-40ec-8f7a-156f0677aff3", limit: "32000", fields: "mispar_rechev,kinuy_mishari", filters: JSON.stringify({ tozeret_cd: Number(cd), shnat_yitzur: y }) });
    if (!rows) { J("km", { cd, model, y, err: "no answer" }); continue; }
    const cars = rows.filter(r => key(r.kinuy_mishari) === model).map(r => Number(r.mispar_rechev)), pick = cars.sort((a, b) => crypto.createHash("md5").update(String(a)).digest("hex") < crypto.createHash("md5").update(String(b)).digest("hex") ? -1 : 1).slice(0, 600), kms = []; let found = 0, asked = 0;
    for (let i = 0; i < pick.length; i += 100) { const part = pick.slice(i, i + 100), t = await api({ resource_id: "56063a99-8a3e-4ff4-912e-5966c0279bad", limit: "200", fields: "mispar_rechev,kilometer_test_aharon", filters: JSON.stringify({ mispar_rechev: part }) }); if (!t) continue; asked += part.length; found += t.length; for (const r of t) { const k = Number(r.kilometer_test_aharon); if (k > 0) kms.push(k); } await sleep(300); }
    kms.sort((a, b) => a - b); J("km", { cd, model, y, cars: cars.length, asked, inTestRegister: found, withKm: kms.length, share: asked ? +(kms.length / asked * 100).toFixed(1) : null, mean: kms.length ? Math.round(kms.reduce((a, b) => a + b, 0) / kms.length) : null, median: kms.length ? kms[kms.length >> 1] : null, under1000: kms.filter(k => k < 1000).length, names: cars.length ? undefined : [...new Set(rows.map(r => key(r.kinuy_mishari)))].filter(n => n.split(" ")[0] === model.split(" ")[0]).slice(0, 12) });
  }
}

// ---------------------------------------------------------------- follow-ups of run 1
async function followUps() {
  const colo = r => String(r.h["cf-ray"] || "").split("-")[1] || "";
  // a page script that is not there (an old page after a release, a new one before it): how long is the 404 kept, by the browser (cache-control) and by Cloudflare (HIT, age)?
  for (const p of ["app.0000000000.js", "app.2412241224.js", "no-such.png", "no-such-2412.png"]) for (let i = 0; i < 3; i++) { const r = await req(SITE + p); J("miss", { p, i, st: r.st, cc: r.h["cache-control"], cf: r.h["cf-cache-status"], age: r.h.age, colo: colo(r) }); await sleep(4000); }
  // other addresses
  for (const u of ["https://ddsabag.github.io/vehicle-app/", "https://ddsabag.github.io/vehicle-app/check/value/", SITE + ".well-known/security.txt", "https://data.gov.il/terms", "https://data.gov.il/he/terms", "https://data.gov.il/he/terms-of-use", "https://data.gov.il/en/terms", "https://data.gov.il/he/pages/terms", "https://data.gov.il/pages/terms", "https://www.gov.il/he/pages/data_gov_il_terms", "https://cdn.jsdelivr.net/npm/@tesseract.js-data/eng@1.0.0/4.0.0_best_int/eng.traineddata.gz", "https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1/tesseract-core-simd-lstm.wasm.js", "https://www.facebook.com/luchitapp/"]) { const r = await follow(u, { headers: { "user-agent": CHROME } }), t = text(r).toString("utf8"); J("more", { u, st: r.st, err: r.err, hops: r.hops, ct: r.h["content-type"], len: t.length, title: unent((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").trim().slice(0, 80), text: /text\/plain/.test(r.h["content-type"] || "") ? t.slice(0, 300) : undefined }); }
  { const r = await follow("https://data.gov.il/he", { headers: { "user-agent": CHROME } }), t = text(r).toString("utf8"); J("datagov", { st: r.st, len: t.length, links: [...new Set([...t.matchAll(/href="([^"]+)"/g)].map(m => m[1]))].filter(h => /term|licen|usage|policy|תנאי|about/i.test(decodeURIComponent(h))).slice(0, 12), words: [...t.matchAll(/["'\/]([a-z0-9\/_-]*(?:terms|license)[a-z0-9\/_-]*)["']/gi)].map(m => m[1]).filter((x, i, a) => a.indexOf(x) === i).slice(0, 15) }); }
  // the dashboard's address must not be offered to a search engine (only its status and its robots words are printed)
  { const r = await follow(SITE + "live"), t = text(r).toString("utf8"); J("live", { st: r.st, hops: r.hops.length, robotsHeader: r.h["x-robots-tag"], robotsMeta: (t.match(/<meta name="robots" content="([^"]*)"/) || [])[1], cc: r.h["cache-control"] }); }
  const { chromium } = await import("playwright"), b = await chromium.launch();
  const step = async (name, fn) => { try { await fn(); } catch (e) { J("fail", { part: "follow: " + name, err: String(e.message).split("\n")[0].slice(0, 200) }); } };
  const open = async (extra = {}) => { const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL", timezoneId: "Asia/Jerusalem", userAgent: CHROME, ...extra }); if (LOCAL) await ctx.route("https://luchit.app/**", async r => { const u = new URL(r.request().url()), x = await fetch(`http://127.0.0.1:${LOCAL}${u.pathname}${u.search}`); await r.fulfill({ status: x.status, contentType: x.headers.get("content-type"), body: Buffer.from(await x.arrayBuffer()) }); }); await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} }); await ctx.route("**/api/**", r => new URL(r.request().url()).hostname === HOST ? r.abort() : r.continue()); return ctx; };
  // the browser itself: is a missing page script read again from its own cache?
  await step("miss-browser", async () => { const ctx = await open({ serviceWorkers: "block" }), pg = await ctx.newPage(); await pg.goto(SITE + "robots.txt"); const o = await pg.evaluate(async () => { const out = []; for (let i = 0; i < 2; i++) { const u = "/app.2412241225.js", r = await fetch(u); await r.text(); await new Promise(x => setTimeout(x, 800)); const e = performance.getEntriesByName(new URL(u, location.href).href).pop(); out.push({ st: r.status, size: e && e.transferSize, ms: e && Math.round(e.duration) }); } return out; }); J("miss-browser", { o }); await ctx.close(); });
  // an old copy of the home page that points at a script that is gone: the page must mend itself (onerror -> ?r=1)
  await step("old-page", async () => { const live = text(await req(SITE)).toString("utf8"), old = live.replace(/\/app\.[0-9a-f]{10}\.js/, "/app.2412241226.js"); const ctx = await open({ serviceWorkers: "block" }); let gave = 0; await ctx.route(u => u.href === SITE, r => { gave++; return r.fulfill({ status: 200, contentType: "text/html; charset=utf-8", body: old }); }); const pg = await ctx.newPage(), bad = []; pg.on("response", r => { if (r.status() >= 400) bad.push(r.status() + " " + r.url().slice(0, 80)); }); await pg.goto(SITE, { waitUntil: "load" }); await pg.waitForTimeout(5000); J("old-page", { swapped: old !== live, gave, url: pg.url(), ready: await pg.evaluate(() => document.body.classList.contains("rdy") || !!document.querySelector("#plate")), app: await pg.evaluate(() => typeof window.appBack === "function"), bad }); await ctx.close(); });
  // where the mail links land, and odd links to the home page
  for (const p of ["magazine/?subscribed=1", "magazine/?subscribed=expired", "magazine/?subscribed=error", "business/?updates=1", "business/?updates=expired", "business/?updates=error", "?plate=abc", "?plate=123", "?cmp=broken", "?compare=,,,", "?plate=4444444", "#nothing-here", "?utm_source=facebook&utm_medium=social&utm_campaign=post", "?r=1"]) await step(p, async () => {
    const ctx = await open(), pg = await ctx.newPage(), errs = [], bad = []; pg.on("pageerror", e => errs.push(String(e).slice(0, 160))); pg.on("response", r => { if (r.status() >= 400) bad.push(r.status() + " " + r.url().replace(/filters=.*$/, "filters=...").slice(0, 100)); });
    let o = {}; try { const r = await pg.goto(SITE + p, { waitUntil: "load", timeout: 45000 }); await pg.waitForTimeout(p.includes("4444444") ? 14000 : 3500); o = await pg.evaluate(() => ({ title: document.title, msgs: [...document.querySelectorAll('[role="status"],[role="alert"],[aria-live],.msg,.toast,#out .card h2')].filter(e => e.getClientRects().length && e.innerText.trim()).map(e => e.innerText.trim().replace(/\s+/g, " ").slice(0, 140)).slice(0, 5), input: (document.querySelector("#plate") || {}).value })); o.st = r.status(); } catch (e) { errs.push("open: " + String(e.message).split("\n")[0].slice(0, 120)); }
    if (p.includes("4444444")) { o = { st: o.st, title: /לוחית/.test(o.title || ""), msgs: (o.msgs || []).length, notFound: (o.msgs || []).some(m => /לא נמצא/.test(m)) }; }   // a looked-up number: only pass or fail
    J("land", { p, ...o, errs, bad: [...new Set(bad)].slice(0, 5) }); await ctx.close();
  });
  await b.close();
}

await served();
for (const [name, fn] of [["crawl", crawl], ["ext", external], ["routes", routes], ["headers", headers], ["browser", browser], ["speed", speed], ["psi", psi], ["km", km], ["follow", followUps]]) if (PARTS.has(name)) { mark(name + " starts"); try { await fn(); } catch (e) { J("fail", { part: name, err: String(e.stack || e).slice(0, 400) }); } }
await sleep(200); mark("done");
process.exit(0);
