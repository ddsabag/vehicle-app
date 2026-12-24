// pictures for the release card: the page as an iPhone on iOS 15.4 shows it, before the fix (main) and after (this branch)
const http = require("http"), fs = require("fs"), path = require("path"), { webkit, devices } = require("playwright");
const ROOT = "/w", MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const serve = (index) => new Promise((ok) => { const s = http.createServer((q, r) => { let p = decodeURIComponent(q.url.split("?")[0]); const f = p === "/" ? index : path.join(ROOT, p); if (!fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(r); }); s.listen(0, "127.0.0.1", () => ok(s)); });
(async () => {
  const b = await webkit.launch();
  for (const [name, index] of [["before", "/o/index-main.html"], ["after", "/w/index.html"]]) {
    const s = await serve(index), url = `http://127.0.0.1:${s.address().port}/`;
    const ctx = await b.newContext({ ...devices["iPhone 12"], viewport: { width: 390, height: 760 }, deviceScaleFactor: 2, locale: "he-IL", timezoneId: "Asia/Jerusalem" });
    await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {}
      try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {}
      window.__got = []; window.__say = [];
      Object.defineProperty(Navigator.prototype, "canShare", { value: () => true, configurable: true });
      Object.defineProperty(Navigator.prototype, "share", { value: async (d) => { const f = (d.files || [])[0]; if (!f) { window.__got.push("no file"); return; } let dim = ""; if (/image/.test(f.type)) { const i = new Image(); i.src = URL.createObjectURL(f); await i.decode(); dim = " " + i.naturalWidth + "x" + i.naturalHeight; const r = new FileReader(); r.onload = () => { window.__png = r.result; }; r.readAsDataURL(f); } window.__got.push(f.name + " " + f.size + dim); }, configurable: true });
      addEventListener("DOMContentLoaded", () => { const t = document.getElementById("toast"); if (t) new MutationObserver(() => { if (t.textContent.trim()) window.__say.push(t.textContent.trim()); }).observe(t, { childList: true, characterData: true, subtree: true }); }); });
    await ctx.route(/^https?:\/\/(?!127\.0\.0\.1)/, (r) => { const u = new URL(r.request().url()); const f = path.join(ROOT, u.pathname); if (u.hostname === "luchit.app" && /\.json$/.test(u.pathname) && fs.existsSync(f)) return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(f) }); return r.abort(); });
    const p = await ctx.newPage(), er = []; p.on("pageerror", (e) => { if (!/^\/[\w.-]+\.\w+\//.test(e.message)) er.push(e.message.split("\n")[0]); });
    await p.goto(url, { waitUntil: "load" }); await p.waitForTimeout(2500); await p.screenshot({ path: `/o/${name}-home.png` });
    await p.fill("#plate", "7654321"); await p.tap("#go"); await p.waitForTimeout(4000); await p.screenshot({ path: `/o/${name}-car.png` });
    console.log(name, b.version(), "| text on the page:", await p.evaluate(() => (document.getElementById("out") || { innerText: "" }).innerText.length), "characters | car page:", await p.evaluate(() => !!document.querySelector("#chead .mini-plate")), "| errors:", er.slice(0, 2).join(" / ") || "none");
    if (name === "after") {   // the share picture, the PDF and the picture on the share card, which draw rounded boxes
      const got = () => p.evaluate(() => { const g = window.__got.join(", ") || "nothing", t = window.__say.join(" / ") || "nothing"; window.__got = []; window.__say = []; return "gave " + g + " | said " + t; });
      await p.evaluate(() => { window.scrollTo(0, 0); }); await p.tap("#chead [data-act=share]"); await p.waitForTimeout(5000); console.log("share:", await got()); const png = await p.evaluate(() => window.__png || ""); if (png) fs.writeFileSync("/o/share-picture.png", Buffer.from(png.split(",")[1], "base64"));
      await p.tap("#chead [data-act=cmenu]"); await p.tap(".ch-menu [data-act=pdfReport]"); await p.waitForTimeout(12000); console.log("PDF:", await got());
      console.log("share card picture:", await p.evaluate(() => { const c = [...document.querySelectorAll("#out img, #out canvas")].filter((e) => /share|card|prev/i.test(e.className + " " + (e.parentElement || {}).className + " " + e.id)); return c.map((e) => e.tagName + " " + (e.naturalWidth || e.width) + "x" + (e.naturalHeight || e.height)).join(", ") || "none"; }));
      await p.screenshot({ path: "/o/after-car-full.png", fullPage: true });
    }
    await ctx.close(); s.close();
  }
  await b.close();
})().catch((e) => { console.log("cap failed: " + e.message.split("\n")[0]); process.exit(1); });
