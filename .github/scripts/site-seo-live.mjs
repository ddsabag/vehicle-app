// One-off, read-only look at the live site for the SEO check of 24.12.2026: every address in the sitemap against the file in the repo, what
// search and AI crawlers receive (by user agent), compression and revalidation, and how the main page types load on a slow phone.
// GET only; no plate is typed, analytics is off (navigator.webdriver, and /api/e is blocked), and no business number is printed.
// Run: inspect.yml, script=site-seo-live.mjs, on this branch.
import fs from "node:fs";
import crypto from "node:crypto";
import https from "node:https";
import { chromium } from "playwright";
const SITE = "https://luchit.app", UA = "luchit-smoke/1.0", T = 20000;
const sha = t => crypto.createHash("sha1").update(t).digest("hex").slice(0, 10);
const get = (path, h = {}, opt = {}) => fetch(path.startsWith("http") ? path : SITE + path, { redirect: "manual", signal: AbortSignal.timeout(T), headers: { "user-agent": UA, ...h }, ...opt });
const pool = async (items, n, fn) => { const out = []; let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]).catch(e => ({ err: String(e.cause?.code || e.name || e) })); } })); return out; };

console.log("== 1. every sitemap address, live against the repo");
const locs = [...(await (await get("/sitemap.xml")).text()).matchAll(/<loc>([^<]+)</g)].map(m => m[1]);
const repoLocs = [...fs.readFileSync("sitemap.xml", "utf8").matchAll(/<loc>([^<]+)</g)].map(m => m[1]);
console.log("live sitemap", locs.length, "repo sitemap", repoLocs.length, "same list", locs.join() === repoLocs.join());
const file = u => { const p = new URL(u).pathname; return p.endsWith("/") ? p.slice(1) + "index.html" : p.slice(1); };
const norm = t => t.replace(/\r\n/g, "\n").replace(/<script[^>]*cloudflareinsights[\s\S]*?<\/script>/g, "").replace(/<!-- Cloudflare[\s\S]*?-->/g, "").replace(/\s+$/g, "");
const res = await pool(locs, 6, async u => { const r = await get(u), t = await r.text(); let f = ""; try { f = fs.readFileSync(file(u), "utf8"); } catch {}
  return { u: new URL(u).pathname, s: r.status, same: norm(t) === norm(f), len: t.length, flen: f.length, xr: r.headers.get("x-robots-tag"), lm: r.headers.get("last-modified"), cs: r.headers.get("cf-cache-status"),
    cf: /cdn-cgi|cloudflareinsights|email-protection/.test(t) && !/cdn-cgi|cloudflareinsights|email-protection/.test(f), canon: (/<link rel="canonical" href="([^"]+)"/.exec(t) || [])[1] === u }; });
const by = k => { const o = {}; for (const r of res) o[r[k]] = (o[r[k]] || 0) + 1; return JSON.stringify(o); };
console.log("status", by("s"), "| same as repo", by("same"), "| self canonical", by("canon"), "| x-robots-tag", by("xr"), "| cache", by("cs"), "| edge adds a script", by("cf"));
for (const r of res.filter(r => r.err || r.s !== 200 || !r.canon || !r.same).slice(0, 25)) console.log("  look:", JSON.stringify(r));
const one = res.find(r => !r.same && !r.err);
if (one) { const a = norm(await (await get(one.u)).text()), b = norm(fs.readFileSync(file(SITE + one.u), "utf8")); let i = 0; while (i < a.length && a[i] === b[i]) i++; console.log("  first difference on", one.u, "at", i, "| live:", JSON.stringify(a.slice(Math.max(0, i - 60), i + 160)), "| repo:", JSON.stringify(b.slice(Math.max(0, i - 60), i + 160))); }

console.log("\n== 2. what crawlers receive");
const M = "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; ";
const BOTS = { browser: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
  Googlebot: "Mozilla/5.0 (Linux; Android 6.0.1; Nexus 5X Build/MMB29P) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
  "Google-InspectionTool": "Mozilla/5.0 (compatible; Google-InspectionTool/1.0;)", GoogleOther: "Mozilla/5.0 (compatible; GoogleOther)",
  bingbot: M + "bingbot/2.0; +http://www.bing.com/bingbot.htm) Chrome/143.0.0.0 Safari/537.36",
  GPTBot: M + "GPTBot/1.3; +https://openai.com/gptbot)", "OAI-SearchBot": M + "OAI-SearchBot/1.3; +https://openai.com/searchbot)", "ChatGPT-User": M + "ChatGPT-User/1.0; +https://openai.com/bot)",
  ClaudeBot: M + "ClaudeBot/1.0; +claudebot@anthropic.com)", "Claude-User": M + "Claude-User/1.0; +Claude-User@anthropic.com)", "Claude-SearchBot": M + "Claude-SearchBot/1.0; +https://www.anthropic.com)",
  PerplexityBot: M + "PerplexityBot/1.0; +https://perplexity.ai/perplexitybot)", "Perplexity-User": M + "Perplexity-User/1.0; +https://perplexity.ai/perplexity-user)",
  Applebot: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15 (Applebot/0.1; +http://www.apple.com/go/applebot)",
  Amazonbot: M + "Amazonbot/0.1; +https://developer.amazon.com/support/amazonbot) Chrome/119.0.6045.214 Safari/537.36", "meta-externalagent": "meta-externalagent/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)",
  "meta-externalfetcher": "meta-externalfetcher/1.1 (+https://developers.facebook.com/docs/sharing/webmasters/crawler)", CCBot: "CCBot/2.0 (https://commoncrawl.org/faq/)", Bytespider: "Mozilla/5.0 (compatible; Bytespider; spider-feedback@bytedance.com)",
  DuckAssistBot: "DuckAssistBot/1.2; (+http://duckduckgo.com/duckassistbot.html)", "MistralAI-User": M + "MistralAI-User/1.0; +https://docs.mistral.ai/robots)", facebookexternalhit: "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)",
  WhatsApp: "WhatsApp/2.23.20.0", TelegramBot: "TelegramBot (like TwitterBot)", Twitterbot: "Twitterbot/1.0", LinkedInBot: "LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +http://www.linkedin.com)" };
const PATHS = ["/", "/robots.txt", "/llms.txt", "/sitemap.xml", "/check/", "/check/value/", "/model/", "/magazine/fuel-2026/"];
const ref = {};
for (const [n, ua] of Object.entries(BOTS)) {
  const row = [];
  for (const p of PATHS) try { const r = await get(p, { "user-agent": ua, accept: "text/html,*/*" }), t = norm(await r.text()), h = sha(t); if (n === "browser") ref[p] = h;
    const chal = /cf-chl|challenge-platform\/h|Just a moment|Attention Required|Sorry, you have been blocked/i.test(t) || r.headers.get("cf-mitigated");
    row.push(r.status + (h === ref[p] ? "=" : "~" + t.length) + (chal ? "!CHALLENGE" : "")); } catch (e) { row.push("err " + (e.cause?.code || e.name)); }
  console.log(n.padEnd(22), row.join("  "));
}
console.log("(= the same text the browser got; paths:", PATHS.join(" "), ")");

console.log("\n== 3. compression and revalidation");
const raw = (p, h) => new Promise(res => { const r = https.get(SITE + p, { headers: { "user-agent": UA, ...h } }, x => { let n = 0; x.on("data", d => n += d.length); x.on("end", () => res({ s: x.statusCode, n, enc: x.headers["content-encoding"] || "none", etag: x.headers.etag, lm: x.headers["last-modified"], link: x.headers.link, alt: x.headers["alt-svc"], hv: x.httpVersion })); }); r.on("error", e => res({ s: "err " + e.code })); r.setTimeout(T, () => r.destroy()); });
const model = locs.find(u => /\/model\/corolla/.test(u)) || locs.find(u => /\/model\/[^/]+\//.test(u)), brand = locs.find(u => /\/brand\/[^/]+\//.test(u));
const TYPES = { home: "/", model: new URL(model).pathname, models: "/model/", brand: new URL(brand).pathname, check: "/check/", value: "/check/value/", guide: "/guide/buy-used-car/", magazine: "/magazine/", article: "/magazine/fuel-2026/" };
for (const [n, p] of Object.entries({ ...TYPES, sitemap: "/sitemap.xml", modelsjson: "/models.json", modelstats: "/modelstats.json" })) {
  const o = {}; for (const e of ["identity", "gzip", "br", "zstd"]) { const r = await raw(p, { "accept-encoding": e }); o[e] = `${r.s} ${r.enc} ${r.n}`; o.last = r; }
  const again = o.last.etag ? await raw(p, { "accept-encoding": "gzip", "if-none-match": o.last.etag }) : null, since = o.last.lm ? await raw(p, { "accept-encoding": "gzip", "if-modified-since": o.last.lm }) : null;
  console.log(n.padEnd(11), p, "| identity", o.identity, "| gzip", o.gzip, "| br", o.br, "| zstd", o.zstd, "| etag", !!o.last.etag, "304:", again?.s, "| last-modified", o.last.lm, "304:", since?.s, "| alt-svc", o.last.alt || "", "| link", o.last.link || "");
}

console.log("\n== 4. loading on a slow phone (4x slower processor, 1.6 Mbit/s, 150 ms), median of 3");
const b = await chromium.launch();
const med = a => a.sort((x, y) => x - y)[Math.floor(a.length / 2)];
for (const [n, p] of Object.entries(TYPES)) {
  const runs = [];
  for (let k = 0; k < 3; k++) {
    const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block",
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36" });
    await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} });
    await ctx.route(/\/api\/e(\?|$)|google-analytics|doubleclick/, r => r.abort());
    const page = await ctx.newPage(), c = await ctx.newCDPSession(page), errs = [], hosts = {}, types = {}, big = []; let total = 0; const url = {};
    page.on("pageerror", e => errs.push(e.message.slice(0, 100))); page.on("console", m => { if (m.type() === "error") errs.push("console: " + m.text().slice(0, 140)); });
    await c.send("Network.enable"); await c.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 }); await c.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    c.on("Network.responseReceived", e => { url[e.requestId] = [e.response.url, e.type]; });
    c.on("Network.loadingFinished", e => { const [u, ty] = url[e.requestId] || ["?", "?"]; let h = "?"; try { h = new URL(u).host; } catch {} total += e.encodedDataLength; hosts[h] = (hosts[h] || 0) + 1; types[ty] = (types[ty] || 0) + e.encodedDataLength; big.push([e.encodedDataLength, u.replace(SITE, "")]); });
    await page.addInitScript(() => { window.__m = { lcp: 0, el: "", cls: 0, src: [], tbt: 0 };
      new PerformanceObserver(l => { for (const e of l.getEntries()) { __m.lcp = e.startTime; __m.el = (e.element?.tagName || "?") + (e.element?.id ? "#" + e.element.id : "") + (e.element?.className && typeof e.element.className === "string" ? "." + e.element.className.split(" ")[0] : "") + " size " + e.size + (e.url ? " " + e.url.slice(-50) : "") + " " + (e.element?.textContent || "").trim().slice(0, 40); } }).observe({ type: "largest-contentful-paint", buffered: true });
      new PerformanceObserver(l => { for (const e of l.getEntries()) if (!e.hadRecentInput) { __m.cls += e.value; for (const s of e.sources || []) __m.src.push(e.value.toFixed(3) + " " + (s.node?.nodeName || "?") + (s.node?.id ? "#" + s.node.id : "") + (s.node?.className && typeof s.node.className === "string" ? "." + s.node.className.split(" ")[0] : "")); } }).observe({ type: "layout-shift", buffered: true });
      new PerformanceObserver(l => { for (const e of l.getEntries()) __m.tbt += Math.max(0, e.duration - 50); }).observe({ type: "longtask", buffered: true }); });
    const raw0 = k ? null : await (await get(p)).text();
    try { await page.goto(SITE + p, { waitUntil: "load", timeout: 60000 }); } catch (e) { errs.push("goto " + e.name); }
    await page.waitForTimeout(3500);
    const m = await page.evaluate(() => { const nav = performance.getEntriesByType("navigation")[0], fcp = performance.getEntriesByName("first-contentful-paint")[0];
      return { ...__m, fcp: fcp?.startTime || 0, dcl: nav.domContentLoadedEventEnd, load: nav.loadEventEnd, text: document.body.innerText.length, links: document.querySelectorAll('a[href^="/"],a[href^="https://luchit.app"]').length, h1: [...document.querySelectorAll("h1")].map(h => h.innerText.trim().slice(0, 60)), title: document.title, sw: document.documentElement.scrollWidth, vw: innerWidth }; });
    if (raw0) { const tx = raw0.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim(); m.raw = { text: tx.length, links: (raw0.replace(/<script[\s\S]*?<\/script>/g, "").match(/<a\s[^>]*href="(\/|https:\/\/luchit\.app)/g) || []).length }; }
    runs.push({ ...m, total, hosts, types, big: big.sort((a, z) => z[0] - a[0]).slice(0, 6), errs }); await ctx.close();
  }
  const r = runs[0], g = k => Math.round(med(runs.map(x => x[k])));
  console.log(`\n-- ${n} ${p}\nFCP ${g("fcp")} LCP ${g("lcp")} DCL ${g("dcl")} load ${g("load")} ms | blocking ${g("tbt")} ms | CLS ${runs.map(x => x.cls.toFixed(3)).join("/")} | transfer ${Math.round(med(runs.map(x => x.total)) / 1024)} KB`);
  console.log("LCP element:", runs.map(x => x.el).join(" || ")); if (runs.some(x => x.src.length)) console.log("shifts:", [...new Set(runs.flatMap(x => x.src))].slice(0, 8).join("; "));
  console.log("by type KB:", Object.entries(r.types).map(([k, v]) => k + " " + Math.round(v / 1024)).join(", "), "| hosts:", JSON.stringify(r.hosts)); console.log("biggest:", r.big.map(([s, u]) => Math.round(s / 1024) + "KB " + u.slice(0, 90)).join(" ; "));
  console.log("text without script", r.raw?.text, "after script", r.text, "| internal links without script", r.raw?.links, "after", r.links, "| h1", JSON.stringify(r.h1), "| wider than screen", r.sw > r.vw);
  if (r.errs.length) console.log("errors:", [...new Set(r.errs)].slice(0, 5).join(" | "));
}
await b.close();
console.log("\n== done");
