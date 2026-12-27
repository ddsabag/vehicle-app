// Where a typed plate goes on the live site, seen from a real browser (25.12.2026, the privacy page checked against the site itself, not the
// code): the address each page opens, every host it calls and which of them see the number, what the page counter sends, cookies, and whether
// the live legal pages say what main says. Nothing is counted: every statistics message is caught in the page and thrown away.
// The made-up plate only (76-543-21, in no register); opens three pages, once. What is read here is the address and the calls, and they do not
// depend on whether the car exists.
import { chromium } from "playwright";
import fs from "node:fs";
const PLATE = "7654321", DEMO = PLATE, SITE = "https://luchit.app";
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36";
const text = h => h.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();

console.log("== the live legal pages against main's files (words only)");
for (const [path, file] of [["/terms/", "terms/index.html"], ["/privacy.html", "privacy.html"], ["/business/", "business/index.html"], ["/accessibility/", "accessibility/index.html"], ["/magazine/", "magazine/index.html"]]) {
  try {
    const r = await fetch(SITE + path, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(20000) });
    const live = text(await r.text()), main = text(fs.readFileSync(file, "utf8"));
    let i = 0; while (i < live.length && live[i] === main[i]) i++;
    console.log(`${path} ${r.status} ${live === main ? "SAME" : `DIFFERENT at ${i}: live "${live.slice(i, i + 80)}" / main "${main.slice(i, i + 80)}"`} (${live.length} letters)`);
  } catch (e) { console.log(`${path} not read: ${String(e.message).slice(0, 90)}`); }
}

const has = (s, p) => { const d = String(s || ""); return d.includes(p) || d.includes(p.replace(/^(\d{2})(\d{3})(\d{2})$/, "$1-$2-$3")); };
const b = await chromium.launch(), reqs = [], sent = [], cookies = new Set();
let step = "";
const ctx = await b.newContext({ userAgent: UA, viewport: { width: 390, height: 844 }, isMobile: true, locale: "he-IL" });
await ctx.exposeFunction("__out", (via, u, t) => { sent.push({ step, via, u, t }); });
await ctx.addInitScript(() => {
  // the page sends no statistics to an automated browser; here it must, so that the messages can be read. None of them leaves this page
  Object.defineProperty(Navigator.prototype, "webdriver", { get: () => false });
  const keep = (via, u, d) => { const put = t => { try { window.__out(via, String(u), String(t == null ? "" : t).slice(0, 8000)); } catch {} }; if (d instanceof Blob) d.text().then(put); else put(d); };
  const STAT = /cdn-cgi\/rum|cloudflareinsights\.com\/cdn|\/api\/e(\?|$)/;
  navigator.sendBeacon = (u, d) => { keep("beacon", u, d); return true; };
  const O = XMLHttpRequest.prototype.open, S = XMLHttpRequest.prototype.send, F = window.fetch;
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = String(u); return O.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (d) { if (STAT.test(this.__u)) return keep("xhr", this.__u, d); return S.apply(this, arguments); };
  window.fetch = function (u, o) { const s = String(u && u.url || u); if (STAT.test(s)) { keep("fetch", s, o && o.body); return Promise.resolve(new Response(null, { status: 204 })); } return F.apply(this, arguments); };
});
await ctx.route(/cdn-cgi\/rum|\/api\/e(\?|$)/, r => r.abort());   // a second lock on the same door
const p = await ctx.newPage();
p.on("request", r => reqs.push({ step, doc: r.isNavigationRequest() && r.frame() === p.mainFrame(), url: r.url(), ref: r.headers().referer || "", body: r.postData() || "" }));
p.on("response", async r => { try { const c = await r.headerValue("set-cookie"); if (c) c.split("\n").forEach(x => cookies.add(new URL(r.url()).host + ": " + x.split("=")[0])); } catch {} });
const settle = async ms => { try { await p.waitForLoadState("networkidle", { timeout: ms }); } catch {} await p.waitForTimeout(5000); };

step = "information page"; await p.goto(SITE + "/check/", { waitUntil: "domcontentloaded", timeout: 45000 }); await settle(15000);
step = "number typed in its box"; await p.fill("form.pcheck input[name=plate]", PLATE); await p.click("form.pcheck button[type=submit]"); await settle(45000);
const after = await p.evaluate(() => ({ url: location.href, screen: document.body.dataset.screen || "", cookie: document.cookie.split(";").map(s => s.trim().split("=")[0]).filter(Boolean), ls: Object.keys(localStorage), ss: Object.keys(sessionStorage) }));
step = "number after a # (home page)"; await p.goto(`${SITE}/#${DEMO}`, { waitUntil: "domcontentloaded", timeout: 45000 }); await settle(15000);
step = "leaving"; await p.goto("about:blank"); await p.waitForTimeout(1500);

const at = (s, n) => s === "number after a # (home page)" || s === "leaving" ? has(n, DEMO) || has(n, PLATE) : has(n, PLATE);
console.log("\n== the page addresses opened, in order");
for (const r of reqs.filter(r => r.doc)) console.log(`[${r.step}] ${r.url}`);
console.log(`\n== after the check: address ${after.url} · screen ${after.screen}\n   cookies seen by the page: ${after.cookie.join(", ") || "none"} · all cookies kept: ${(await ctx.cookies()).map(c => c.domain + " " + c.name).join(", ") || "none"} · set-cookie headers: ${[...cookies].join(", ") || "none"}\n   localStorage: ${after.ls.join(", ") || "none"}\n   sessionStorage: ${after.ss.join(", ") || "none"}`);
console.log("\n== hosts called, and how many of the calls carried the number (in the address / in the body / in the referrer)");
const hosts = {};
for (const r of reqs) { let h; try { h = new URL(r.url).host; } catch { continue; } if (!h) continue; const k = `[${r.step}] ${h}`, o = hosts[k] ??= { n: 0, url: 0, body: 0, ref: 0 }; o.n++; let u = r.url; try { u = decodeURIComponent(r.url); } catch {} if (at(r.step, u)) o.url++; if (at(r.step, r.body)) o.body++; if (at(r.step, r.ref)) o.ref++; }
for (const [k, o] of Object.entries(hosts)) console.log(`${k}: ${o.n} calls, number in ${o.url} / ${o.body} / ${o.ref}`);
const own = reqs.filter(r => /own-data/.test(r.url)).map(r => r.url.split("/").slice(-2).join("/"));
console.log(`ownership file by the last three digits: ${own.join(", ") || "not asked for"}`);
console.log("\n== statistics messages (caught, not sent)");
for (const m of sent) {
  let j = null; try { j = JSON.parse(m.t); } catch {}
  const where = (() => { try { const u = new URL(m.u, SITE); return u.host + u.pathname; } catch { return m.u; } })();
  if (/rum|insights/.test(where)) console.log(`[${m.step}] ${m.via} ${where}: location="${j && j.location}" referrer="${j && j.referrer}" keys=${j ? Object.keys(j).join(",") : m.t.slice(0, 200)} · number inside: ${has(m.t, PLATE) || has(m.t, DEMO) ? "YES" : "no"}`);
  else console.log(`[${m.step}] ${m.via} ${where}: ${j ? `${j.n} {${Object.keys(j.p || {}).join(",")}}` : m.t.slice(0, 120)} · number inside: ${has(m.t, PLATE) || has(m.t, DEMO) ? "YES" : "no"}`);
}
if (!sent.length) console.log("none caught");
await b.close();
