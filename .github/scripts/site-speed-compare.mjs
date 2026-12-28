// How the new version's home page would be scored by the daily speed watch (analytics/web_watch.py: PageSpeed mobile, median of 3, a rule under 88 for three
// days in a row). The same engine (Lighthouse, mobile, simulated network) on this machine: the new version's build, main's build, and the live site as the
// yardstick between this machine and Google's. Reads only; three loads of one live page.
import fs from "node:fs"; import path from "node:path"; import http from "node:http"; import zlib from "node:zlib"; import { execFile, execFileSync } from "node:child_process"; import { promisify } from "node:util";
const go = promisify(execFile);   // not the waiting kind: the little server that answers the browser lives in this same process
const ROOT = process.cwd(), sh = (c, cwd = ROOT) => execFileSync("bash", ["-c", c], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 256e6 });
sh(`mkdir -p /tmp/minify /tmp/lh && cd /tmp/minify && npm init -y >/dev/null && npm i --ignore-scripts --no-audit --no-fund terser@5.51.2 >/dev/null && cd /tmp/lh && npm init -y >/dev/null && npm i --no-audit --no-fund lighthouse@12 >/dev/null`);
sh("git fetch -q --depth=1 origin main && git worktree add -q --detach /tmp/tree-main FETCH_HEAD");
const { chromium } = await import("playwright"), CHROME = chromium.executablePath();
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", json: "application/json", xml: "application/xml", png: "image/png", css: "text/css", woff2: "font/woff2", txt: "text/plain", ico: "image/x-icon", svg: "image/svg+xml" };
const serve = dir => new Promise(ok => { const s = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html"; const f = path.join(dir, path.normalize(p));
  if (!f.startsWith(dir) || !fs.existsSync(f) || !fs.statSync(f).isFile()) { r.writeHead(404); return r.end("no"); } const e = f.split(".").pop(), b = fs.readFileSync(f), text = /^(html|js|json|xml|css|txt|svg)$/.test(e);
  r.writeHead(200, { "content-type": TYPES[e] || "application/octet-stream", "cache-control": "max-age=600", ...(text ? { "content-encoding": "gzip" } : {}) }); r.end(text ? zlib.gzipSync(b) : b); }); s.listen(0, "127.0.0.1", () => ok(s)); });
const med = a => [...a].sort((x, y) => x - y)[a.length >> 1];
async function score(name, url) { const S = [], L = [], T = [], C = [], W = []; for (let i = 0; i < 5; i++) { const f = `/tmp/lh/${name.replace(/[^a-z]+/g, "-")}-${i}.json`;
  try { await go("/tmp/lh/node_modules/.bin/lighthouse", [url, "--quiet", "--only-categories=performance", "--form-factor=mobile", "--output=json", `--output-path=${f}`, "--chrome-flags=--headless=new --no-sandbox"], { env: { ...process.env, CHROME_PATH: CHROME }, timeout: 120000 }); } catch (e) { console.log(name, "run failed:", String(e.stderr || e.message).slice(-200)); continue; }
  const j = JSON.parse(fs.readFileSync(f, "utf8")), a = j.audits; S.push(Math.round(j.categories.performance.score * 100)); L.push(Math.round(a["largest-contentful-paint"].numericValue)); T.push(Math.round(a["total-blocking-time"].numericValue)); C.push(+a["cumulative-layout-shift"].numericValue.toFixed(3)); W.push(Math.round(a["total-byte-weight"].numericValue / 1024)); }
  console.log(`${name}: score ${med(S)} (${S.join(" ")}) · LCP ${med(L)} ms (${L.join(" ")}) · blocking ${med(T)} ms · shift ${med(C)} · weight ${med(W)} KB`); }
for (const [name, dir] of [["version", ROOT], ["main", "/tmp/tree-main"]]) { const src = `/tmp/speed-${name}`; sh(`rm -rf ${src} && mkdir -p ${src} && git -C ${dir} archive HEAD | tar -x -C ${src} && mkdir -p ${src}/.github/scripts/node_modules && cp -r /tmp/minify/node_modules/. ${src}/.github/scripts/node_modules/ && cd ${src} && node .github/scripts/web-build.mjs site`);
  const s = await serve(`${src}/site`); await score(name + "-built", `http://127.0.0.1:${s.address().port}/`); s.close();
  const s2 = await serve(src); await score(name + "-plain (what the automatic move back would serve)", `http://127.0.0.1:${s2.address().port}/`); s2.close(); }
await score("live", "https://luchit.app/");
