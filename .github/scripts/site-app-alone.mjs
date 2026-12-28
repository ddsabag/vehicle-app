// A bad day for the app (nothing here touches luchit.app, and nothing is sent): the page as it is packed into the app, on a phone-sized screen, checks real
// cars from the ministry's register while our own side is gone. Five days: everything answers; our domain does not exist (Cloudflare's account or the domain
// is lost); our domain and our GitHub account answer "not found" (GitHub's account is lost); both are asked and never answer; and only the registers are slow.
// Two apps: the one people have (release/1.41.0) and the new version. The cars are read at run time, stay in memory and are never printed; nor is any text of
// a result: only times, counts and the names of the parts that are missing against the first day.
import fs from "node:fs"; import path from "node:path"; import { execFileSync } from "node:child_process"; import { createRequire } from "node:module";
import { anyCars } from "./datasets.mjs";
const ROOT = process.cwd(), W = "/tmp/alone", sh = (c, cwd = ROOT) => execFileSync("bash", ["-c", c], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
const { BRIDGE } = createRequire(import.meta.url)("./ui-flows.cjs");
fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
const APPS = { "app 1.41.0": "release/1.41.0", "app 1.42.0": "product/next-2812" }, dirs = {};
for (const [name, ref] of Object.entries(APPS)) {
  const d = `${W}/${name.replace(/\W+/g, "-")}`; dirs[name] = d;
  if (process.env.LOCAL) sh(`mkdir -p ${d} && git archive origin/${ref} | tar -x -C ${d}`);
  else sh(`git fetch -q --depth=1 origin ${ref} && mkdir -p ${d} && git archive FETCH_HEAD | tar -x -C ${d}`);
}
const PACKED = /^(index\.html|market\.json|modelstats\.json|models\.json|settlements\.json|lib\/.+|cars\/.+)$/;   // android/app/build.gradle.kts, copyWebApp
const MIME = { html: "text/html; charset=utf-8", js: "text/javascript", json: "application/json", woff2: "font/woff2", svg: "image/svg+xml", png: "image/png", css: "text/css" };
const file = (r, dir, p, only) => { const f = path.join(dir, path.normalize("/" + p)); return (only && !PACKED.test(p)) || !f.startsWith(dir + "/") || !fs.existsSync(f) || fs.statSync(f).isDirectory()
  ? r.fulfill({ status: 404, body: "" }) : r.fulfill({ status: 200, headers: { "content-type": MIME[f.split(".").pop()] || "application/octet-stream", "access-control-allow-origin": "*" }, body: fs.readFileSync(f) }); };
const gone = r => r.abort("namenotresolved"), none = r => r.fulfill({ status: 404, contentType: "text/html", headers: { "access-control-allow-origin": "*" }, body: "<h1>404</h1>" }), hang = () => {};
const DAYS = {
  "all answers": {},
  "no domain (Cloudflare or the domain is lost)": { site: gone },
  "no GitHub (site and data branches say 404)": { site: none, raw: none },
  "our side never answers": { site: hang, raw: hang },
};
const { chromium } = await import("playwright");
const cars = process.env.LOCAL ? ["7654321"] : [...new Set([...(await anyCars(3)), ...(await anyCars(3))])].slice(0, 3);   // LOCAL=1: the built-in example, to try this script itself
console.log(`cars read from the register: ${cars.length}`);
const browser = await chromium.launch(), seen = {};
for (const [name, dir] of Object.entries(dirs)) for (const [day, how] of Object.entries(DAYS)) {
  const asked = { site: 0, raw: 0, gov: 0, other: 0 };
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "he-IL", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" });
  await ctx.route("**/*", r => { const u = new URL(r.request().url()), h = u.hostname;
    if (h === "appassets.androidplatform.net") return file(r, dir, decodeURIComponent(u.pathname).replace(/^\/assets\//, ""), true);
    if (/(^|\.)luchit\.app$/.test(h)) { asked.site++; return how.site ? how.site(r) : file(r, dir, decodeURIComponent(u.pathname).slice(1) || "index.html"); }
    if (h === "raw.githubusercontent.com") { asked.raw++; return how.raw ? how.raw(r) : r.continue(); }
    if (/data\.gov\.il$/.test(h)) { asked.gov++; return r.continue(); }
    asked.other++; return r.abort(); });
  await ctx.addInitScript(({ bridge }) => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {}
    window.AndroidApp = Object.fromEntries(bridge.map(n => [n, () => (n === "alertsState" ? "on" : n === "readClipboard" ? "" : n === "systemDark" ? false : undefined)])); }, { bridge: BRIDGE });
  const errs = [], out = [];
  for (const [i, plate] of cars.entries()) {
    const page = await ctx.newPage(); page.on("pageerror", e => errs.push(String(e.message).replace(/\d{5,}/g, "#").slice(0, 90)));
    const t0 = Date.now(); let open = 0, shown = 0, why = "";
    try {
      await page.goto("https://appassets.androidplatform.net/assets/index.html", { waitUntil: "domcontentloaded", timeout: 30000 }); open = Date.now() - t0;
      await page.waitForSelector("#plate", { state: "visible", timeout: 15000 });
      await page.fill("#plate", plate); const t1 = Date.now(); await page.click("#go", { timeout: 10000 });
      await page.waitForFunction(() => { const o = document.querySelector("#out"); return o && (o.querySelector(".msg.edge") || /סקירה/.test(o.innerText)); }, null, { timeout: 60000 }); shown = Date.now() - t1;
      if (await page.evaluate(() => !!document.querySelector("#out .msg.edge"))) why = "the page shows an error message";
      await page.waitForTimeout(12000);   // the parts that come later
      const parts = await page.evaluate(() => { const o = document.querySelector("#out"); return { heads: [...new Set([...o.querySelectorAll("h2,h3,h4,summary,.sec-t,.card-t")].map(h => h.innerText.replace(/\s+/g, " ").trim()).filter(t => t && t.length < 34 && !/\d/.test(t)))],
        wait: [...o.querySelectorAll(".skel,.sk,.loading,[aria-busy=true]")].filter(x => x.getClientRects().length).length, len: o.innerText.replace(/\s+/g, " ").length }; });
      const key = `${name}|${i}`; if (!seen[key]) seen[key] = parts;
      const lost = seen[key].heads.filter(h => !parts.heads.includes(h));
      out.push(`car ${i + 1}: ${why || "result"} in ${(shown / 1000).toFixed(1)} s, ${parts.heads.length} headings${lost.length ? `, missing ${lost.length}: ${lost.join(" / ")}` : ""}, text ${Math.round(100 * parts.len / seen[key].len)}% of the first day, still waiting ${parts.wait}`);
    } catch (e) { out.push(`car ${i + 1}: NO RESULT (${e.name}) after ${((Date.now() - t0) / 1000).toFixed(0)} s, page opened in ${open} ms`); }
    if (i === 0) {   // the data files of our own that the app also carries inside
      const own = await page.evaluate(async () => { const lim = (p, ms) => Promise.race([Promise.resolve().then(p), new Promise((_, no) => setTimeout(() => no(new Error("over " + ms / 1000 + " s")), ms))]), o = {};
        const F = { models: () => typeof loadModelIndex === "function" ? loadModelIndex() : undefined, stats: () => typeof loadModelStats === "function" ? loadModelStats() : undefined,
          market: () => typeof loadMarket === "function" ? loadMarket() : undefined, settlements: () => typeof loadSettlements === "function" ? loadSettlements() : undefined };
        for (const [k, f] of Object.entries(F)) { const t = performance.now(); try { const v = await lim(f, 45000); o[k] = `${v === undefined ? "no such function" : v ? "ok" : "EMPTY"} ${((performance.now() - t) / 1000).toFixed(1)} s`; } catch (e) { o[k] = "FAILED " + String(e.message).slice(0, 40); } } return o; }).catch(e => ({ all: "FAILED " + e.message.slice(0, 60) }));
      out.push("own files: " + Object.entries(own).map(([k, v]) => `${k} ${v}`).join(", "));
    }
    await page.close();
  }
  console.log(`\n== ${name} · ${day}`); for (const l of out) console.log("  " + l);
  console.log(`  asked: our site ${asked.site}, GitHub data ${asked.raw}, registers ${asked.gov}, others stopped ${asked.other} · page errors ${errs.length}${errs.length ? ": " + [...new Set(errs)].slice(0, 3).join(" | ") : ""}`);
  await ctx.close();
}
await browser.close();
