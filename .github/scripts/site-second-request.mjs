// Probe (23.12.2026, not for main): the page's second request on real cars. inspect.yml script=site-second-request.mjs, QUERIES "n=33;old=6;seed=1".
// Each sampled car is opened twice in this checkout's index.html: as it is, and with the first request to one register never answered (the ministry
// itself answers the second). The two pages must read the same, tab by tab. old= opens some of them a third time, the same way, in main's page.
// "count" = the recall list's own row count, read for a car with no open recall. only=count,tech limits the registers.
// The report is public: counts, registers and seconds only. Plates are sampled inside the runner and never printed, nor is any text of a page.
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { execFileSync } from "node:child_process";
const OPTS = Object.fromEntries(String(process.env.QUERIES || "").split(";").map(s => s.split("=")).filter(a => a[1]));
const N = Number(OPTS.n || 33), OLD = Number(OPTS.old || 6), MAIN = OPTS.main || "31a02c14c";
const API = "https://data.gov.il/api/3/action/datastore_search", sleep = ms => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync("index.html", "utf8"), block = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SETS = Object.fromEntries([...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
const MODEL = Object.fromEntries([...html.slice(html.indexOf("const MODEL_SETS")).slice(0, 600).matchAll(/(\w+):\s*"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
const REGS = [...["tech", "cont", "owners", "recall", "import", "public", "tag", "dpf"].map(k => [k, SETS[k]]), ...["wltp", "counts", "price"].map(k => [k, MODEL[k]]), ["count", "count"]].filter(([k]) => !OPTS.only || OPTS.only.split(",").includes(k));
const HITS = []; const room = async n => { for (;;) { const t = Date.now() - 60000; while (HITS.length && HITS[0] < t) HITS.shift(); if (HITS.length + n <= 56 || !HITS.length) return; await sleep(500); } };
async function get(params) { await room(1); for (let a = 0; ; a++) { HITS.push(Date.now()); try { const r = await fetch(API + "?" + new URLSearchParams(params), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error("HTTP " + r.status); return (await r.json()).result; } catch (e) { if (a > 2) throw e; await sleep(4000 * (a + 1)); } } }
try { console.log("ministry speaks HTTP/" + execFileSync("curl", ["-s", "-o", "/dev/null", "-w", "%{http_version}", "-m", "30", `${API}?resource_id=${SETS.active}&limit=0`]).toString()); } catch (e) { console.log("curl: " + e.message.slice(0, 80)); }

// the sample: cars made since 2017 (every register can hold them), and a few personal imports
const plates = [];
for (let i = 0; plates.length < N && i < N * 3; i++) {
  const imp = i % 6 === 5, id = imp ? SETS.import : SETS.active, f = { shnat_yitzur: 2017 + (i % 9) };
  try { const tot = (await get({ resource_id: id, filters: JSON.stringify(f), limit: 0 })).total; const r = await get({ resource_id: id, filters: JSON.stringify(f), limit: 1, offset: Math.floor(Math.random() * tot), fields: "mispar_rechev" });
    const p = String(r.records[0].mispar_rechev); if (!plates.includes(p)) plates.push(p); } catch (e) { console.log("sample: " + e.message.slice(0, 60)); }
}
console.log(`sampled ${plates.length} cars`);
fs.mkdirSync("/tmp/oldpage", { recursive: true });
if (OLD) fs.writeFileSync("/tmp/oldpage/index.html", await (await fetch(`https://raw.githubusercontent.com/ddsabag/vehicle-app/${MAIN}/index.html`)).text());
const serve = root => new Promise(res => { const s = http.createServer((q, r) => { let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html"; const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { "content-type": f.endsWith(".html") ? "text/html; charset=utf-8" : f.endsWith(".js") ? "text/javascript" : "application/octet-stream" }); fs.createReadStream(f).pipe(r); }).listen(0, "127.0.0.1", () => { s.unref(); res(`http://127.0.0.1:${s.address().port}/`); }); });
const NEWURL = await serve(process.cwd()), OLDURL = OLD ? await serve("/tmp/oldpage") : "";
const { chromium } = await import("playwright"), b = await chromium.launch();
async function open(base, plate, hang) {
  await room(18);
  const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" });
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("reviewAsked", "1"); } catch {} });
  let held = 0, second = 0, n = 0; const page = await ctx.newPage(), perr = []; page.on("pageerror", e => perr.push(1));
  await ctx.route("**/*", route => { const u = route.request().url();
    if (/google-analytics|googletagmanager|cloudflareinsights|clarity|hotjar|\/api\/e/.test(u)) return route.abort();
    if (/data\.gov\.il/.test(u)) { n++; HITS.push(Date.now()); const q = new URL(u).searchParams, id = q.get("resource_id"), lim = q.get("limit"); if (/^(101|102|301)$/.test(lim) || (lim === "0" && q.has("offset"))) second++;
      const it = hang === "count" ? id === SETS.recall && lim === "0" && !q.has("offset") : id === hang && /^(100|300)$/.test(lim);
      if (hang && it && !held) { held++; return; } }   // never answered
    return route.continue(); });
  const t0 = Date.now(); let out;
  try {
    await page.goto(base + "?plate=" + plate, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForFunction(() => document.querySelector("#out .id-card") || document.querySelector("#out .msg.edge"), null, { timeout: 50000 });
    const ms = Date.now() - t0; await page.waitForTimeout(1500);
    const head = await page.evaluate(() => ({ car: !!document.querySelector("#out .id-card"), said: /חלק ממאגרי משרד התחבורה לא ענו|מידע על ריקולים לא זמין/.test(document.querySelector("#out").textContent), lost: typeof current !== "undefined" && current ? [...(current.errs || []).map(s => s.key), ...(current.modelErr ? ["model"] : [])] : [], hedge: typeof current !== "undefined" && current ? current.hedge : "", tabs: [...document.querySelectorAll("#out .tabs [data-tab]")].map(x => x.dataset.tab), top: document.querySelector("#out").innerText.replace(/\s+/g, " ") }));
    const tabs = {}; for (const k of head.tabs) { await page.click(`.tabs [data-tab="${k}"]`); await page.waitForTimeout(k === "buy" ? 900 : 300); tabs[k] = await page.evaluate(() => document.querySelector("#tabpanel").textContent.replace(/\s+/g, " ").trim()); }
    out = { ...head, tabs, ms };
  } catch (e) { out = { car: false, err: e.message.slice(0, 60), ms: Date.now() - t0 }; }
  await ctx.close(); return { ...out, held, second, n, perr: perr.length };
}
const stat = {}, ms = [], bad = []; let natural = 0, calm = 0, partialCalm = 0;
for (let i = 0; i < plates.length; i++) {
  const [k, id] = REGS[i % REGS.length], s = stat[k] ||= { opens: 0, notAsked: 0, whole: 0, same: 0, secs: [], old: [] };
  const a = await open(NEWURL, plates[i], null); calm++; ms.push(a.ms); if (a.second) natural++; if ((a.lost || []).length) partialCalm++;
  const h = await open(NEWURL, plates[i], id); s.opens++;
  if (!h.held) { s.notAsked++; continue; }   // a model the page did not ask this list for
  s.secs.push(+(h.ms / 1000).toFixed(1)); if (h.car && !h.said && !(h.lost || []).length) s.whole++;
  const diff = a.car && h.car ? Object.keys(a.tabs).filter(t => a.tabs[t] !== (h.tabs || {})[t]) : ["no car: " + (h.err || a.err || "message")];
  if (!diff.length && a.top === h.top) s.same++; else bad.push(`${k}: differs in ${diff.join("+") || "the header"} (calm page lacked ${(a.lost || []).join("+") || "nothing"}, held page lacked ${(h.lost || []).join("+") || "nothing"})`);
  if (a.perr || h.perr) bad.push(`${k}: page errors ${a.perr}/${h.perr}`);
  if (i < OLD) { const o = await open(OLDURL, plates[i], id); s.old.push(`${(o.ms / 1000).toFixed(1)}s ${o.said || (o.lost || []).length ? "partial" : "whole"}`); }
}
await b.close();
for (const [k, s] of Object.entries(stat)) console.log(`${k.padEnd(7)} held ${s.opens - s.notAsked} of ${s.opens}: whole ${s.whole}, reads the same ${s.same}, seconds ${s.secs.join(" ")}${s.old.length ? ` | main's page: ${s.old.join(", ")}` : ""}`);
ms.sort((x, y) => x - y); console.log(`calm opens ${calm}: seconds p50 ${(ms[Math.floor(ms.length / 2)] / 1000).toFixed(1)}, p90 ${(ms[Math.floor(ms.length * 0.9)] / 1000).toFixed(1)}, max ${(ms.at(-1) / 1000).toFixed(1)}; ${natural} sent a second request on their own, ${partialCalm} partial`);
for (const x of bad) console.log("DIFF " + x);
console.log(bad.length ? `${bad.length} to look at` : "every held page reads like the calm one");
