// One visit to the home page in a real browser, twice: (1) the live site as it is, counting which requests a Worker answers by the routes that
// are live now (read from Cloudflare) and by the header the Worker adds; (2) the same page as a visitor gets it when the day's free requests
// are used up: straight from GitHub Pages, with the API answering Cloudflare's 1027 page. One page load each; the sample car only.
import fs from "node:fs"; import { chromium } from "playwright";
const routes = JSON.parse(fs.readFileSync(process.env.RUNNER_TEMP + "/routes.json", "utf8")).result, rx = p => new RegExp("^" + p.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*") + "$");
// Cloudflare picks the most specific pattern: the longest one that fits
const owner = u => { const s = u.hostname + u.pathname + u.search, hit = routes.filter(r => rx(r.pattern).test(s)).sort((a, b) => b.pattern.length - a.pattern.length)[0]; return hit ? hit.script || "straight" : "straight"; };
const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
const visit = async (name, args, prepare) => {
  const b = await chromium.launch({ args }), c = await b.newContext({ viewport: { width: 390, height: 844 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 luchit-smoke/1.0" });
  const seen = [], errors = []; c.on("response", async r => { const u = new URL(r.url()); if (u.hostname !== "luchit.app") return; const h = r.headers(); seen.push({ p: u.pathname, q: !!u.search, s: r.status(), by: owner(u), head: "referrer-policy" in h, server: h["server"] || "", sw: r.fromServiceWorker() }); });
  if (prepare) await prepare(c);
  const p = await c.newPage(); p.on("pageerror", e => errors.push(String(e.message).slice(0, 160)));
  const t0 = Date.now(); const r = await p.goto("https://luchit.app/", { waitUntil: "load", timeout: 60000 }); await p.waitForTimeout(5000);
  const net = seen.filter(x => !x.sw);
  console.log(`--- ${name}: / -> ${r.status()} (${(await p.title()).slice(0, 60)}), ${net.length} requests to luchit.app in ${Date.now() - t0} ms, server ${[...new Set(net.map(x => x.server))].join(", ")}`);
  const by = {}; for (const x of net) by[x.by] = (by[x.by] || 0) + 1; console.log("by the live routes:", JSON.stringify(by), "| with the Worker's header:", net.filter(x => x.head).length);
  for (const x of net.filter(x => x.by !== "straight" || x.head || x.s >= 400)) console.log("  ", x.s, x.p + (x.q ? "?…" : ""), "->", x.by, x.head ? "(header)" : "");
  await p.screenshot({ path: `${OUT}/${name}-home.png` });
  return { b, c, p, errors, seen };
};
const check = async (v, name) => {   // the sample car, as a person types it
  const box = v.p.locator("input[inputmode=numeric], input[type=tel], input#plate").first(); await box.fill("7654321"); await box.press("Enter"); await v.p.waitForTimeout(9000);
  const text = (await v.p.locator("body").innerText()).replace(/\s+/g, " "); await v.p.screenshot({ path: `${OUT}/${name}-car.jpg`, type: "jpeg", quality: 45 }); console.log("PICTURE " + fs.readFileSync(`${OUT}/${name}-car.jpg`).toString("base64"));
  console.log(`${name}: a check of the sample car -> address ${v.p.url().replace(/plate=\d+/, "plate=sample")}, ${text.length} letters on the screen, page errors ${v.errors.length} ${v.errors.slice(0, 2).join(" | ")}`);
};
if (!process.argv.includes("--over-only")) { const live = await visit("live", []); await live.b.close(); }
const over = await visit("quota-over", ["--host-resolver-rules=MAP luchit.app 185.199.108.153"], async c => { await c.route(/luchit\.app\/(api|live)/, r => r.fulfill({ status: 429, contentType: "text/html", body: "<title>Worker exceeded free tier daily request limit | luchit.app | Cloudflare</title>error code: 1027" })); });
await check(over, "quota-over");
for (const u of ["/check/", "/magazine/", "/privacy.html", "/go/fb", "/robots.txt", "/no-such-page-probe"]) { const r = await over.p.goto("https://luchit.app" + u, { waitUntil: "domcontentloaded" }).catch(e => ({ status: () => e.name, headers: () => ({}) })); console.log(`quota-over: ${u} -> ${r.status()} from ${r.headers().server || "-"} (${(await over.p.title().catch(() => "")).slice(0, 60)})`); }
await over.b.close();
