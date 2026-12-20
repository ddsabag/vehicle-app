// One-off live check after the site design release of 20.12.2026 (recommendations 4, 6 and 7): the font files brand.mjs lists answer, the home
// page and sw.js carry the new pieces, and in a real browser (first visit, wide screen and phone) the band, the plate field and the magazine
// pictures look as built, with no failed same-origin request and no page error. Read-only: it opens the home page only, types no plate, and
// prints pass/fail lines without any number from the business. Run: inspect.yml, script=site-release-check.mjs, on the probe branch.
import { chromium } from "playwright";
import { FONT_FILES } from "./brand.mjs";
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/");
const out = []; let bad = 0;
const check = (ok, what) => { out.push(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };

// 1. the files
const html = await (await fetch(SITE + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } })).text();
for (const k of ["bh-1", "mgz-l", "assistant-hebrew-800-normal.woff2", "assistant-latin-800-normal.woff2", "ibm-plex-mono-latin-600-normal.woff2"])
  check(html.includes(k), `index.html has ${k}`);
const sw = await (await fetch(SITE + "sw.js?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } })).text();
for (const f of ["assistant-hebrew-800-normal.woff2", "ibm-plex-mono-latin-600-normal.woff2"]) check(sw.includes(f), `sw.js precaches ${f}`);
for (const [family, w, sub, file] of FONT_FILES) {
  const r = await fetch(SITE + "lib/fonts/" + file);
  const n = r.ok ? (await r.arrayBuffer()).byteLength : 0;
  check(r.ok && n > 1000, `font ${family} ${w} ${sub}: HTTP ${r.status}${r.ok ? "" : ""}`);
}

// 2. the browser
const b = await chromium.launch();
for (const c of [{ n: "wide 1440, first visit", w: 1440, h: 900 }, { n: "wide 1000, first visit", w: 1000, h: 760 }, { n: "phone 390, first visit", w: 390, h: 844, phone: true }]) {
  const ctx = await b.newContext({ viewport: { width: c.w, height: c.h }, isMobile: !!c.phone, hasTouch: !!c.phone, locale: "he-IL",
    userAgent: c.phone ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" : undefined });
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} });
  await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, r => r.abort());
  const page = await ctx.newPage(); const failed = [], errs = [];
  page.on("response", r => { const u = r.url(); if (u.startsWith(SITE) && r.status() >= 400) failed.push(`${r.status()} ${u.replace(SITE, "/")}`); });
  page.on("requestfailed", r => { const u = r.url(); if (u.startsWith(SITE)) failed.push(`failed ${u.replace(SITE, "/")} ${r.failure()?.errorText || ""}`); });
  page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
  await page.goto(SITE + "?rc=" + Date.now(), { waitUntil: "load" }); await page.waitForTimeout(2500);
  const m = await page.evaluate(async () => { await document.fonts.ready; const q = s => document.querySelector(s), vis = e => !!e && e.getClientRects().length > 0 && getComputedStyle(e).display !== "none";
    const lines = e => vis(e) ? Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) : 0;
    const f = q("#f"), pl = q("#f .plate");
    return { promise: vis(q(".promise")) ? lines(q(".promise")) : 0, promiseSize: vis(q(".promise")) ? getComputedStyle(q(".promise")).fontSize : "", bh1: vis(q(".bhero .bh-1")), bhTitle: vis(q(".bhero b")),
      formW: Math.round(f.getBoundingClientRect().width), plateH: Math.round(pl.getBoundingClientRect().height), hero: !!q("#out .hero"), trust: vis(q(".trust")),
      a800: document.fonts.check('800 28px "Assistant"', "מספר"), plex600: document.fonts.check('600 32px "IBM Plex Mono"', "76-543-21"),
      faces: [...document.fonts].filter(x => x.status === "loaded").map(x => `${x.family.replace(/"/g, "")} ${x.weight}`).sort().filter((v, i, a) => a.indexOf(v) === i).join(", ") }; });
  const wide = c.w >= 1000;
  check(m.hero, `${c.n}: the first visit's hero is shown`);
  check(m.promise === 2, `${c.n}: the sentence shows on two lines (${m.promise}, ${m.promiseSize})`);
  if (wide) { check(m.bh1 && !m.bhTitle, `${c.n}: the band shows the search words under the sentence, not the old headline`); check(m.formW === 540, `${c.n}: the plate field is 540px wide (${m.formW})`); check(m.plateH === 70, `${c.n}: the plate is 70px high (${m.plateH})`); }
  else check(m.formW > 300 && m.plateH === 64, `${c.n}: the phone plate field keeps its size (${m.formW}x${m.plateH})`);
  check(m.trust, `${c.n}: the trust line is shown`);
  check(m.a800, `${c.n}: Assistant 800 is loaded`);
  out.push(`     ${c.n}: loaded faces: ${m.faces}`);
  // the magazine card, once it is in view
  await page.evaluate(() => { const c = [...document.querySelectorAll("#out .card")].find(x => x.textContent.includes("מהמגזין")); if (c) c.scrollIntoView({ block: "center" }); });
  await page.waitForTimeout(2500);
  const g = await page.evaluate(() => { const c = [...document.querySelectorAll("#out .card")].find(x => x.textContent.includes("מהמגזין")); if (!c) return null;
    const im = [...c.querySelectorAll(".mgz-l img")]; return { rows: c.querySelectorAll("a.row").length, imgs: im.length, loaded: im.filter(i => i.complete && i.naturalWidth > 0).length,
      clipped: [...c.querySelectorAll(".row .t b")].filter(t => t.scrollHeight > t.clientHeight + 1).length }; });
  check(!!g && g.rows === 3, `${c.n}: the magazine card has three articles`);
  check(!!g && g.imgs === g.rows && g.loaded === g.imgs, `${c.n}: every article's picture loaded (${g ? g.loaded + "/" + g.imgs : "no card"})`);
  check(!!g && g.clipped === 0, `${c.n}: no magazine title is cut`);
  check(!failed.length, `${c.n}: no failed request on luchit.app${failed.length ? ": " + [...new Set(failed)].slice(0, 6).join("; ") : ""}`);
  check(!errs.length, `${c.n}: no page error${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
  await ctx.close();
}
await b.close();
console.log(out.join("\n")); console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
