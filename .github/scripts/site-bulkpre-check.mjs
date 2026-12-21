// One-off live check after the list check fix of 21.12.2026 (product/bulk-preload): the free list check asks each ministry register once
// for the whole list (a list filter, the plates in an array), stays far under the ministry's per-address limit, and every row equals the
// car page's. The list holds the example plates only: 38548003 (the project's real-data example car) and the built-in example car 76-543-21
// (answered inside the page; the ministry is never asked about it). It prints pass/fail lines and request counts, nothing else.
// Run: inspect.yml, script=site-bulkpre-check.mjs, on the probe branch.
import { chromium } from "playwright";
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/"), PLATE = "38548003";
const out = []; let bad = 0;
const check = (ok, what) => { out.push(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const get = async p => { const r = await fetch(SITE + p + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } }); return { s: r.status, t: r.ok ? await r.text() : "" }; };

// 1. the files: the published page script carries the new pieces
const home = await get("");
check(home.s === 200, `/: HTTP ${home.s}`);
const src = (home.t.match(/<script src="\/(app\.[0-9a-f]+\.js)"/) || [])[1], js = src ? await get(src) : { s: 200, t: home.t };
check(js.s === 200, `/: the page script answers (${src ? "app.<hash>.js" : "inline"}, HTTP ${js.s})`);
check(js.t.includes("DS_PRE") && js.t.includes("bulkPreload"), "/: the list preload is in the script");
check(['"2-5"', '"6-10"', '"11+"'].every(x => js.t.includes(x)), "/: bulk_check's «לא נבדק» steps are in the script");

// 2. the browser: the website, then the app (a bridge whose every call answers ""), a minute apart to stay gentle with the ministry
const isApi = u => /^https:\/\/data\.gov\.il\/api\//.test(u);
const listForm = u => { try { const f = JSON.parse(new URL(u).searchParams.get("filters") || "{}"); return Object.values(f).some(Array.isArray); } catch { return false; } };
const b = await chromium.launch();
for (const app of [false, true]) {
  const tag = app ? "app" : "website";
  if (app) await new Promise(r => setTimeout(r, 60000));
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL" });
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {} });
  if (app) await ctx.addInitScript(() => { window.AndroidApp = new Proxy({}, { get: () => () => "" }); });
  await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, r => r.abort());
  const page = await ctx.newPage(); const failed = [], errs = [], api = [];
  let phase = "load";
  page.on("request", r => { if (isApi(r.url())) api.push({ phase, list: listForm(r.url()), t: Date.now() }); });
  page.on("response", r => { const u = r.url(); if (u.startsWith(SITE) && r.status() >= 400) failed.push(`${r.status()} ${u.replace(SITE, "/")}`); });
  // a hedged second request that is no longer needed is aborted by the page itself: not a failure
  page.on("requestfailed", r => { const e = r.failure()?.errorText || ""; if (isApi(r.url()) && !/ERR_ABORTED/.test(e)) failed.push(`ministry request failed (${phase}): ${e.slice(0, 40)}`); });
  page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
  await page.goto(SITE + "?rc=" + Date.now(), { waitUntil: "load" }); await page.waitForTimeout(1500);
  phase = "list";
  const m = await page.evaluate(async plate => {
    renderBulk();
    document.querySelector("#bulkIn").value = plate + "\n76-543-21";
    const t = performance.now();
    document.querySelector("[data-act=bulkRun]").click();
    await new Promise(r => setTimeout(r, 200));
    for (let i = 0; i < 600 && !(document.querySelector("#bulkOut table") && !document.querySelector("[data-act=bulkRun]").disabled); i++) await new Promise(r => setTimeout(r, 100));
    const ms = Math.round(performance.now() - t), rows = BULK.map(r => JSON.parse(JSON.stringify(r)));
    return { ms, rows, preLeft: typeof DS_PRE === "undefined" ? -1 : DS_PRE.size, done: !document.querySelector("[data-act=bulkRun]").disabled };
  }, PLATE);
  phase = "page";
  // the same car the way its own page reads it (the full path, recall details included), turned into a row the same way
  const p = await page.evaluate(async plate => JSON.parse(JSON.stringify(bulkRow(await fetchVehicle(plate, new AbortController().signal)))), PLATE);
  phase = "done";
  const real = m.rows.find(r => r.plate === PLATE), demo = m.rows.find(r => r.plate === "7654321");
  const listApi = api.filter(x => x.phase === "list"), pageApi = api.filter(x => x.phase === "page");
  const peak = Math.max(0, ...listApi.map(x => listApi.filter(y => y.t >= x.t && y.t < x.t + 60000).length));
  check(m.done && m.rows.length === 2, `${tag}: the list finished with two rows (${m.rows.length}, ${m.ms} ms)`);
  check(!!real && !real.nf, `${tag}: ${PLATE} was checked (${real ? real.nf || real.status || "checked" : "missing"})`);
  check(!!demo && !demo.nf, `${tag}: the example car 76-543-21 has its row`);
  check(listApi.length > 0 && listApi.some(x => x.list), `${tag}: the ministry was asked with list filters (${listApi.filter(x => x.list).length} of ${listApi.length} requests)`);
  check(listApi.length <= 20 && peak <= 50, `${tag}: requests for the list: ${listApi.length}, the most in one minute ${peak} (the car page alone: ${pageApi.length})`);
  check(m.preLeft === 0, `${tag}: the preloaded rows are cleared after the list`);
  const diff = real ? Object.keys({ ...p, ...real }).filter(k => JSON.stringify(p[k]) !== JSON.stringify(real[k])) : ["(no row)"];
  check(!diff.length, `${tag}: the list row equals the car page's in all ${Object.keys(p).length} fields${diff.length ? `; differs: ${diff.join(", ")}` : ""}`);
  check(!failed.length, `${tag}: no failed request${failed.length ? ": " + failed.slice(0, 4).join("; ") : ""}`);
  check(!errs.length, `${tag}: no page error${errs.length ? ": " + errs.slice(0, 3).join("; ") : ""}`);
  await ctx.close();
}
await b.close();
for (const l of out) console.log(l);
console.log(bad ? `${bad} FAILED` : `all ${out.length} passed`);
process.exit(bad ? 1 : 0);
