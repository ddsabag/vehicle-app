// Probe (24.12.2026, not for main): does the live site show what the release of 24.12 promised? inspect.yml script=site-live-2412.mjs, QUERIES "cars=12".
// It only reads. The report is public: model names, list prices, counts, registers and seconds. Cars are sampled inside the runner; no plate and no
// text of a car page is printed, and a plate is typed into the page, never written in an address of the site.
import fs from "node:fs";
import { execFileSync } from "node:child_process";
const OPTS = Object.fromEntries(String(process.env.QUERIES || "").split(";").map(s => s.split("=")).filter(a => a[1])), CARS = Number(OPTS.cars ?? 12);
const SITE = "https://luchit.app/", API = "https://data.gov.il/api/3/action/datastore_search", sleep = ms => new Promise(r => setTimeout(r, ms));
const git = (...a) => execFileSync("git", a, { maxBuffer: 1 << 28 }).toString(), bad = [];
const text = async u => { for (let i = 0; ; i++) try { const r = await fetch(u, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(40000) }); if (!r.ok) throw new Error("HTTP " + r.status); return await r.text(); } catch (e) { if (i > 2) throw e; await sleep(3000 * (i + 1)); } };
git("fetch", "-q", "--depth", "1", "origin", "main"); const show = f => git("show", "FETCH_HEAD:" + f);
console.log("main is " + git("log", "-1", "--format=%h %cI %s", "FETCH_HEAD").trim());

// 1. the commit the site serves (web-deploy.yml writes it into build.txt; the page itself is built, so it is not main's file)
const built = (await text(SITE + "build.txt?n=" + Date.now())).trim(), head = git("rev-parse", "FETCH_HEAD").trim(), main = show("index.html");
console.log(`the site serves ${built.slice(0, 9)}, ${built === head ? "main's last commit" : "NOT main's last commit " + head.slice(0, 9)}`); if (built !== head) bad.push("the site does not serve main's last commit yet");

// 2. the model list
const L = JSON.parse(await text(SITE + "models.json")), M = JSON.parse(show("models.json")); const same = JSON.stringify(L.rows) === JSON.stringify(M.rows);
console.log(`models.json: ${L.rows.length} rows of ${L.updated || "?"}, ${same ? "main's" : "NOT main's"}`); if (!same) bad.push("the live models.json is not main's");
const odd = L.rows.filter(r => /^(\d)\1{3,}$|^([A-Z])\2{3,}$|^TEST$/.test(r[1])).map(r => r[1]); console.log(`names that are not names: ${odd.length} ${odd.join(" ")}`); if (odd.length) bad.push("names that are not names");
const now = new Date().getFullYear(), ahead = L.rows.filter(r => r[3] > now && r[4]).length; console.log(`rows with a price beside a year that has not begun: ${ahead}`); if (ahead) bad.push("a price beside next year");
for (const [mk, md] of [["טויוטה", "COROLLA"], ["טויוטה", "COROLLA CROSS"], ["טויוטה", "YARIS CROSS"], ["טויוטה", "RAV4"], ["טויוטה", "LAND CRUISER"], ["טויוטה", "C-HR"], ["טויוטה", "HILUX"], ["פולקסווגן", "GOLF"], ["קיה", "SPORTAGE"], ["קיה", "NIRO"], ["סקודה", "SUPERB"], ["שברולט", "TRAVERSE"]]) console.log(`  ${mk} ${md}: ` + (L.rows.filter(r => r[1] === md && r[0].startsWith(mk) && r[4]).map(r => `${r[3]}/${r[4]}`).join(" ") || "none"));

// 3. the search and a model's title, in a browser on the live site
const { chromium } = await import("playwright"), b = await chromium.launch();
const quiet = async ctx => { await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("reviewAsked", "1"); localStorage.setItem("homeSheet", "1"); } catch {} }); };
{ const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" }); await quiet(ctx);
  await ctx.route(u => /google-analytics|googletagmanager|cloudflareinsights/.test(u.href) || /\/api\/e/.test(u.pathname), r => r.abort());
  const p = await ctx.newPage(); await p.goto(SITE, { waitUntil: "domcontentloaded" }); await p.waitForSelector("#homeMark", { state: "attached", timeout: 30000 });
  const out = await p.evaluate(async qs => { await loadModelIndex(); return qs.map(q => { const F = parseFilters(q); return F ? filterGroups(F).map(g => `${g.make} ${g.model} ${g.to}/${g.price}`) : []; }); }, ["SUV עד 100 אלף", "SUV עד 130 אלף", "SUV עד 150 אלף", "גולף עד 200 אלף", "היברידי עד 150 אלף"]);
  ["SUV עד 100 אלף", "SUV עד 130 אלף", "SUV עד 150 אלף", "גולף עד 200 אלף", "היברידי עד 150 אלף"].forEach((q, i) => console.log(`search «${q}»: ${out[i].length} | ${out[i].slice(0, 8).join("; ")}`));
  if (out[0].length) bad.push("«SUV עד 100 אלף» still finds models"); if (!out[3].some(x => /GOLF 2026\/169\.9/.test(x))) bad.push("the Golf is not at 169.9 beside 2026");
  // the same question typed by hand
  await p.evaluate(() => openCompare("search")); await p.fill("#mq", "SUV עד 130 אלף"); await p.waitForTimeout(2500); console.log(`typed «SUV עד 130 אלף»: ${await p.locator("#mres [data-mg]").count()} models on the screen`);
  const t = await p.evaluate(() => [niceModel("ZEEKR 001"), typeof modelTitle === "function" ? modelTitle({ tozeret_nm: "זיקר סין", kinuy_mishari: "ZEEKR 001" }) : "(no modelTitle)", typeof modelTitle === "function" ? modelTitle({ tozeret_nm: "ב מ וו גרמניה", kinuy_mishari: "X1 XDRIVE 20I" }) : ""]); console.log(`titles: ${t.join(" | ")}`); if (!/001/.test(t[0])) bad.push("ZEEKR 001 loses its number");
  await ctx.close(); }

// 4. the model pages
{ const files = git("ls-tree", "-r", "--name-only", "FETCH_HEAD", "model").split("\n").filter(f => /^model\/[^/]+\/index\.html$/.test(f)), line = h => (h.match(/מחירון משרד התחבורה לגרסאות[^<]*/) || h.match(/מחיר המחירון כחדש[^.]*\./) || [""])[0].replace(/<[^>]+>/g, "").trim();
  let ok = 0, eq = 0, withPrice = 0; const show16 = /^model\/(c-hr|camry|carnival|corolla|corolla-cross|hilux|land-cruiser|niro|rav4|santa-fe|sportage|superb|traverse|yaris|yaris-cross|golf)-\d+\//, lines = [];
  for (let i = 0; i < files.length; i += 6) await Promise.all(files.slice(i, i + 6).map(async f => { try { const h = await text(SITE + f.replace(/index\.html$/, "")), l = line(h), m = line(show(f)); ok++; if (l === m) eq++; if (l) withPrice++; if (show16.test(f)) lines.push(`  ${f.split("/")[1]}: ${l || "(no price line)"}`); } catch (e) { bad.push(`${f}: ${e.message.slice(0, 60)}`); } }));
  console.log(`model pages: ${ok} of ${files.length} answer, ${withPrice} have a price line, ${eq} have the same line as main's`); lines.sort().forEach(x => console.log(x)); if (eq !== files.length) bad.push(`${files.length - eq} model pages with another price line than main's`); }

// 5. real cars on the live site: the first request to one register is never answered, and the page has to ask it again and read the same
const block = main.slice(main.indexOf("const PLATE_SETS"), main.indexOf("const MODEL_SETS")), SETS = Object.fromEntries([...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
const MODEL = Object.fromEntries([...main.slice(main.indexOf("const MODEL_SETS")).slice(0, 600).matchAll(/(\w+):\s*"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
const REGS = [...["tech", "owners", "recall", "cont", "import", "public", "tag", "dpf"].map(k => [k, SETS[k]]), ...["wltp", "counts", "price"].map(k => [k, MODEL[k]]), ["count", "count"]];
const HITS = [], room = async n => { for (;;) { const t = Date.now() - 60000; while (HITS.length && HITS[0] < t) HITS.shift(); if (HITS.length + n <= 54 || !HITS.length) return; await sleep(500); } };
async function get(params) { await room(1); for (let a = 0; ; a++) { HITS.push(Date.now()); try { const r = await fetch(API + "?" + new URLSearchParams(params), { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error("HTTP " + r.status); return (await r.json()).result; } catch (e) { if (a > 2) throw e; await sleep(4000 * (a + 1)); } } }
async function sample(id, f) { const tot = (await get({ resource_id: id, filters: JSON.stringify(f), limit: 0 })).total; if (!tot) return ""; const r = await get({ resource_id: id, filters: JSON.stringify(f), limit: 1, offset: Math.floor(Math.random() * tot), fields: "mispar_rechev" }); return String(r.records[0].mispar_rechev); }
async function open(plate, hang) {
  await room(18); const ctx = await b.newContext({ viewport: { width: 1100, height: 900 }, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block" }); await quiet(ctx);
  let held = 0; const page = await ctx.newPage(); let perr = 0; page.on("pageerror", () => perr++);
  await ctx.route("**/*", route => { const u = route.request().url(); if (/google-analytics|googletagmanager|cloudflareinsights|\/api\/e/.test(u)) return route.abort();
    if (/data\.gov\.il/.test(u)) { HITS.push(Date.now()); const q = new URL(u).searchParams, id = q.get("resource_id"), lim = q.get("limit"), it = hang === "count" ? id === SETS.recall && lim === "0" && !q.has("offset") : id === hang && /^(100|300)$/.test(lim); if (hang && it && !held) { held++; return; } }   // never answered
    return route.continue(); });
  const t0 = Date.now(); let out;
  try { await page.goto(SITE, { waitUntil: "domcontentloaded", timeout: 40000 }); await page.waitForSelector("#plate"); await page.fill("#plate", plate); await page.click("#go"); await page.waitForFunction(() => document.querySelector("#out .id-card") || document.querySelector("#out .msg.edge"), null, { timeout: 60000 }); const ms = Date.now() - t0; await page.waitForTimeout(1500);
    const head = await page.evaluate(() => ({ car: !!document.querySelector("#out .id-card"), said: /חלק ממאגרי משרד התחבורה לא ענו|מידע על ריקולים לא זמין/.test(document.querySelector("#out").textContent), lost: current ? [...(current.errs || []).map(s => s.key), ...(current.modelErr ? ["model"] : [])] : [], tabs: [...document.querySelectorAll("#out .tabs [data-tab]")].map(x => x.dataset.tab), top: document.querySelector("#out").innerText.replace(/\s+/g, " ") }));
    const tabs = {}; for (const k of head.tabs) { await page.click(`.tabs [data-tab="${k}"]`); await page.waitForTimeout(k === "buy" ? 1200 : 300); tabs[k] = await page.evaluate(() => document.querySelector("#tabpanel").textContent.replace(/\s+/g, " ").trim()); } out = { ...head, tabs, ms };
  } catch (e) { out = { car: false, err: e.message.split("\n")[0].replace(/\d{5,}/g, "#").slice(0, 70), ms: Date.now() - t0 }; }
  await ctx.close(); return { ...out, held, perr };
}
let whole = 0, heldN = 0, reads = 0; const secs = [], differ = [];
for (let i = 0; i < CARS; i++) { const [k, id] = REGS[i % REGS.length], plate = await sample(SETS.active, { shnat_yitzur: 2017 + (i % 9) }).catch(() => ""); if (!plate) { console.log(`${k}: no car was sampled`); continue; }
  const a = await open(plate, null), h = await open(plate, id); if (!h.held) { console.log(`  ${k}: the page did not ask it for this car`); continue; }
  heldN++; secs.push(+(h.ms / 1000).toFixed(1)); if (h.car && !h.said && !h.lost.length) whole++; else differ.push(`${k} held: ${h.err || "the page says that part is missing (" + (h.lost || []).join("+") + ")"}`);
  const d = a.car && h.car ? Object.keys(a.tabs).filter(t => a.tabs[t] !== (h.tabs || {})[t]) : ["no car"]; if (!d.length && a.top === h.top) reads++; else differ.push(`${k} held: another text in ${d.join("+") || "the header"} (calm page lacked ${(a.lost || []).join("+") || "nothing"})`); if (a.perr || h.perr) differ.push(`${k}: page errors ${a.perr}/${h.perr}`); }
console.log(`one register held, live site: ${heldN} cars, ${whole} whole, ${reads} read the same as the calm page, seconds ${secs.join(" ")}`); differ.forEach(x => console.log("  " + x)); if (whole < heldN) bad.push("a held register left a page partial");

// 6. motorcycles and heavy vehicles: their register publishes no test date, and the page must not say that a register did not answer
let nd = 0, wrong = 0; for (const [key, n] of [["moto", 3], ["heavy", 3]]) for (let i = 0; i < (CARS ? n : 0); i++) { const plate = await sample(SETS[key], {}).catch(() => ""); if (!plate) continue; const a = await open(plate, null); if (!a.car) { console.log(`  ${key}: no page (${a.err || "message"})`); continue; } nd++; if (/לא כל המאגרים ענו/.test(Object.values(a.tabs).join(" ") + a.top) && !(a.lost || []).length) wrong++; }
console.log(`motorcycles and heavy vehicles: ${nd} opened, ${wrong} say that not all registers answered though they did`); if (wrong) bad.push("motorcycles still say that a register did not answer");
await b.close(); console.log(bad.length ? "TO LOOK AT:\n" + bad.map(x => "- " + x).join("\n") : "everything is as promised");
