// pictures for the release card: the page as an iPhone on iOS 15.4 shows it, before the fix (main) and after (this branch)
const http = require("http"), fs = require("fs"), path = require("path"), { webkit, devices } = require("playwright");
const ROOT = "/w", MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const serve = (index) => new Promise((ok) => { const s = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split("?")[0]); const f = p === "/" ? index : path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }); s.listen(0, "127.0.0.1", () => ok(s)); });
(async () => {
  const b = await webkit.launch();
  for (const [name, index] of [["before", "/o/index-main.html"], ["after", "/w/index.html"]]) {
    const s = await serve(index), url = `http://127.0.0.1:${s.address().port}/`;
    const ctx = await b.newContext({ ...devices["iPhone 12"], viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
    await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {} });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => { const u = new URL(r.request().url()); const f = path.join(ROOT, u.pathname); if (u.hostname === "luchit.app" && /\.json$/.test(u.pathname) && fs.existsSync(f)) return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(f) }); return r.abort(); });
    const p = await ctx.newPage(), er = []; p.on("pageerror", (e) => { if (!/^\/[\w.-]+\.\w+\//.test(e.message)) er.push(e.message.split("\n")[0]); });
    await p.goto(url, { waitUntil: "load" }); await p.waitForTimeout(2500); await p.screenshot({ path: `/o/${name}-home.png` });
    await p.fill("#plate", "7654321"); await p.tap("#go"); await p.waitForTimeout(4000); await p.screenshot({ path: `/o/${name}-car.png` });
    console.log(name, b.version(), "| text on the page:", await p.evaluate(() => (document.getElementById("out") || { innerText: "" }).innerText.length), "characters | car page:", await p.evaluate(() => !!document.querySelector("#chead .mini-plate")), "| errors:", er.slice(0, 2).join(" / ") || "none");
    await ctx.close(); s.close();
  }
  await b.close();
})().catch((e) => { console.log("cap failed: " + e.message.split("\n")[0]); process.exit(1); });
