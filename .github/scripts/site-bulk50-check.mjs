// One-off live check after the list check release of 21.12.2026 (product/bulk-50): the free list check holds up to 50 cars, a longer list
// gets a note above the table (on the website with a link to the business waitlist, in the app without one), the note stays out of the PDF,
// and the business page has its fleet line. Read-only: the car data is the page's own built-in example car (the ministry is never asked),
// the lists hold the example plates only, and it prints pass/fail lines without any number from the business.
// Run: inspect.yml, script=site-bulk50-check.mjs, on the probe branch.
import { chromium } from "playwright";
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/");
const out = []; let bad = 0;
const check = (ok, what) => { out.push(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const get = async p => { const r = await fetch(SITE + p + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } }); return { s: r.status, t: r.ok ? await r.text() : "" }; };

// 1. the files
const home = await get(""), biz = await get("business/");
check(home.s === 200, `/: HTTP ${home.s}`);
// the published page loads its script from a minified app.<hash>.js (web-build.mjs); a page served from the repo keeps it inline
const src = (home.t.match(/<script src="\/(app\.[0-9a-f]+\.js)"/) || [])[1], js = src ? await get(src) : { s: 200, t: home.t };
check(js.s === 200, `/: the page script answers (${src ? "app.<hash>.js" : "inline"}, HTTP ${js.s})`);
check(js.t.includes("bulk-over") && js.t.includes("/business/#wl"), "/: the note for a longer list, with the waitlist link, is in the script");
check(["1-10", "11-50", "51-99", "100+", "500+"].every(x => js.t.includes(`"${x}"`)), "/: bulk_check's list size steps are in the script");
check(home.t.includes(".bulk-over a{color:var(--accent)"), "/: the note's link in the accent colour");
check(biz.s === 200, `/business/: HTTP ${biz.s}`);
check(biz.t.includes("<li>בדיקת צי רכב: רשימה של יותר מ-50 רכבים בבת אחת, עם התוצאות במייל.</li>"), "/business/: the fleet line");
check(/<form id="wl"/.test(biz.t), "/business/: the waitlist form the link points to (#wl)");

// 2. the browser: the website, then the app (a bridge whose every call answers "")
const b = await chromium.launch();
for (const app of [false, true]) {
  const tag = app ? "app" : "website";
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL" });
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); } catch {} });
  if (app) await ctx.addInitScript(() => { window.AndroidApp = new Proxy({}, { get: () => () => "" }); });
  await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net|data\.gov\.il/, r => r.abort());
  const page = await ctx.newPage(); const failed = [], errs = [];
  page.on("response", r => { const u = r.url(); if (u.startsWith(SITE) && r.status() >= 400) failed.push(`${r.status()} ${u.replace(SITE, "/")}`); });
  page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
  await page.goto(SITE + "?rc=" + Date.now(), { waitUntil: "load" }); await page.waitForTimeout(1500);
  const m = await page.evaluate(async () => {
    renderBulk();
    const intro = document.querySelector("#out").textContent.includes("(עד 50)");
    // the page's own example car under the two example plates; nothing is fetched
    const orig = fetchVehicle; fetchVehicle = async (pl, sig) => ({ ...(await orig(DEMO_PLATE, sig)), plate: pl });
    document.querySelector("#bulkIn").value = "76-543-21\n44-444-44";
    document.querySelector("[data-act=bulkRun]").click();
    for (let i = 0; i < 100 && !(document.querySelector("#bulkOut table") && !document.querySelector("[data-act=bulkRun]").disabled); i++) await new Promise(r => setTimeout(r, 100));
    const short = { rows: document.querySelectorAll("#bulkOut tr").length - 1, note: !!document.querySelector("#bulkOut .bulk-over") };
    // a list longer than the free check, as runBulk leaves it: the first 50 in the table, the whole list's size in BULK_ALL
    BULK_ALL = 51; document.querySelector("#bulkOut").innerHTML = bulkTable(false);
    const n = document.querySelector("#bulkOut .bulk-over"), a = n && n.querySelector("a");
    const long = { text: n ? n.textContent : "", href: a ? a.getAttribute("href") : "", shown: !!n && n.getClientRects().length > 0,
      linkColour: a ? getComputedStyle(a).color : "", accent: (() => { const x = document.createElement("i"); x.style.color = "var(--accent)"; document.body.append(x); const c = getComputedStyle(x).color; x.remove(); return c; })() };
    // the PDF: stop at the capture and read what would be drawn
    let html = ""; loadScript = async () => {}; captureEl = async el => { html = el.innerHTML; throw new Error("stop"); };
    await bulkPdf(document.querySelector("[data-act=bulkPdf]") || document.createElement("button"));
    const clear = document.querySelector("[data-act=bulkClear]"); if (clear) clear.click();
    return { intro, short, long, pdf: { drawn: html.includes("<table"), note: html.includes("bulk-over") }, cleared: BULK_ALL === 0 && BULK.length === 0 };
  });
  check(m.intro, `${tag}: the tool says "(עד 50)"`);
  check(m.short.rows === 2 && !m.short.note, `${tag}: a list of two cars: two rows and no note (${m.short.rows} rows${m.short.note ? ", a note" : ""})`);
  check(m.long.shown && m.long.text.includes("ברשימה יש 51 רכבים") && m.long.text.includes("נבדקים 50 הראשונים"), `${tag}: a list of 51 cars: the note says how many and that the first 50 were checked`);
  if (app) check(!m.long.href && !/עסקים|תשלום|מחיר/.test(m.long.text), `${tag}: the note has no link and no word on business, payment or price`);
  else check(m.long.href === "/business/#wl" && m.long.text.includes("לרשימת ההמתנה לעסקים") && m.long.linkColour === m.long.accent, `${tag}: the note links to the business waitlist, in the accent colour (${m.long.href || "no link"})`);
  check(m.pdf.drawn && !m.pdf.note, `${tag}: the PDF draws the table without the note`);
  check(m.cleared, `${tag}: clearing the list resets it`);
  check(!errs.length, `${tag}: no page error${errs.length ? " (" + errs.join(" | ") + ")" : ""}`);
  check(!failed.length, `${tag}: no failed request on the site${failed.length ? " (" + failed.slice(0, 5).join(", ") + ")" : ""}`);
  await ctx.close();
}

// 3. the business page in a browser: the fleet line is the first thing under «מה אנחנו בוחנים»
{
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL" });
  await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, r => r.abort());
  const page = await ctx.newPage(); const errs = []; page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
  await page.goto(SITE + "business/?rc=" + Date.now(), { waitUntil: "load" }); await page.waitForTimeout(1000);
  const first = await page.evaluate(() => { const h = [...document.querySelectorAll("h2")].find(x => x.textContent.includes("מה אנחנו בוחנים")); const li = h && h.parentElement.querySelector("li"); return li ? li.textContent.trim() : ""; });
  check(first.startsWith("בדיקת צי רכב: רשימה של יותר מ-50 רכבים"), "business page: the fleet line comes first under «מה אנחנו בוחנים»");
  check(!errs.length, `business page: no page error${errs.length ? " (" + errs.join(" | ") + ")" : ""}`);
  await ctx.close();
}
await b.close();
console.log(out.join("\n"));
console.log(bad ? `\n${bad} of ${out.length} checks FAILED` : `\nall ${out.length} checks passed`);
process.exit(bad ? 1 : 0);
