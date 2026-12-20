// One-off live check after the hand-kept pages release of 20.12.2026 (privacy, terms, accessibility, business on brand.mjs): each page
// answers, declares the Assistant 800 faces and preloads its four fonts, and in a real browser (phone 390 light, wide 1280 dark) loads with
// no failed same-origin request and no page error, with the logo's 800 loaded, the page title at 28px, every text weight one the page loads,
// every text size on the six-step scale, cards on the shadow without a border, and no sideways scroll. Read-only: it opens these four pages
// only and prints pass/fail lines without any number from the business. Run: inspect.yml, script=site-handkept-check.mjs, on the probe branch.
import { chromium } from "playwright";
import { SIZE_PX } from "./brand.mjs";
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/");
const PAGES = ["privacy.html", "terms/", "accessibility/", "business/"];
const PRELOADS = ["assistant-hebrew-400-normal.woff2", "assistant-hebrew-700-normal.woff2", "assistant-hebrew-800-normal.woff2", "assistant-latin-400-normal.woff2"];
const SIX = Object.values(SIZE_PX);
// sizes already known to be off, with the fix waiting on its own branch: printed as a note, not a failure (any other size fails)
const KNOWN = {};   // was business/ 16.8px h2 + 11.67px small until product/handkept-sizes reached main (20.12)
const out = []; let bad = 0;
const check = (ok, what) => { out.push(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

// 1. the files
for (const p of PAGES) {
  const r = await fetch(SITE + p + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } });
  const html = r.ok ? await r.text() : "";
  check(r.status === 200, `/${p}: HTTP ${r.status}`);
  const face = f => new RegExp(`@font-face\\{[^}]*font-weight:800[^}]*${esc(f)}`).test(html);
  check(face("assistant-hebrew-800-normal.woff2") && face("assistant-latin-800-normal.woff2"), `/${p}: declares Assistant 800 (Hebrew and Latin)`);
  const pre = PRELOADS.filter(f => new RegExp(`<link[^>]*rel="?preload"?[^>]*/lib/fonts/${esc(f)}[^>]*>`).test(html));
  check(pre.length === PRELOADS.length, `/${p}: preloads ${pre.length} of ${PRELOADS.length} fonts${pre.length < PRELOADS.length ? " (missing " + PRELOADS.filter(f => !pre.includes(f)).join(", ") + ")" : ""}`);
}

// 2. the browser
const b = await chromium.launch();
for (const c of [{ n: "phone 390, light", w: 390, h: 844, phone: true, dark: false }, { n: "wide 1280, dark", w: 1280, h: 860, dark: true }]) {
  for (const p of PAGES) {
    const ctx = await b.newContext({ viewport: { width: c.w, height: c.h }, isMobile: !!c.phone, hasTouch: !!c.phone, locale: "he-IL", colorScheme: c.dark ? "dark" : "light",
      userAgent: c.phone ? "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1" : undefined });
    await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); } catch {} });
    await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, r => r.abort());
    const page = await ctx.newPage(); const failed = [], errs = [];
    page.on("response", r => { const u = r.url(); if (u.startsWith(SITE) && r.status() >= 400) failed.push(`${r.status()} ${u.replace(SITE, "/")}`); });
    page.on("requestfailed", r => { const u = r.url(); if (u.startsWith(SITE)) failed.push(`failed ${u.replace(SITE, "/")} ${r.failure()?.errorText || ""}`); });
    page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
    await page.goto(SITE + p + "?rc=" + Date.now(), { waitUntil: "load" }); await page.waitForTimeout(1500);
    const m = await page.evaluate(async () => {
      await document.fonts.ready;
      const h1 = document.querySelector("main h1, h1"), cards = [...document.querySelectorAll("main .card")];
      const texty = [...document.body.querySelectorAll("*")].filter(e => e.getClientRects().length && [...e.childNodes].some(n => n.nodeType === 3 && n.textContent.trim()));
      const weights = new Set(), sizes = new Map();
      for (const e of texty) { const s = getComputedStyle(e); if (/Assistant/.test(s.fontFamily)) weights.add(s.fontWeight); const px = Math.round(parseFloat(s.fontSize) * 100) / 100;
        const k = String(px); if (!sizes.has(k)) sizes.set(k, `${e.tagName.toLowerCase()}${e.className && typeof e.className === "string" ? "." + e.className.trim().split(/\s+/)[0] : ""}`); }
      return { h1: h1 ? `${getComputedStyle(h1).fontSize} ${getComputedStyle(h1).fontWeight}` : "", logo: !!document.querySelector("header.top b"), footer: !!document.querySelector("footer"),
        a800: [...document.fonts].some(f => f.family.replace(/"/g, "") === "Assistant" && String(f.weight) === "800" && f.status === "loaded"),
        faces: [...document.fonts].filter(x => x.status === "loaded").map(x => `${x.family.replace(/"/g, "")} ${x.weight}`).sort().filter((v, i, a) => a.indexOf(v) === i).join(", "),
        weights: [...weights].sort(), sizes: [...sizes].map(([px, el]) => [Number(px), el]),
        cards: cards.length, cardOk: cards.filter(e => { const s = getComputedStyle(e); return s.boxShadow !== "none" && parseFloat(s.borderTopWidth) === 0 && s.borderTopLeftRadius === "16px"; }).length,
        cardShadow: cards.length ? getComputedStyle(cards[0]).boxShadow : "",
        wide: document.documentElement.scrollWidth - innerWidth };
    });
    const tag = `${c.n} /${p}`;
    check(m.h1 === "28px 700", `${tag}: the page title is 28px bold (${m.h1 || "no h1"})`);
    check(m.logo && m.footer, `${tag}: the site header and footer are there`);
    check(m.a800, `${tag}: Assistant 800 (the logo) is loaded`);
    check(m.weights.every(w => ["400", "700", "800"].includes(w)), `${tag}: every text weight is one the page loads (${m.weights.join("/")})`);
    const known = KNOWN[p] || { px: [] }, off = m.sizes.filter(([px]) => !SIX.includes(px) && !known.px.includes(px)), offKnown = m.sizes.filter(([px]) => known.px.includes(px));
    check(!off.length, `${tag}: every text size is on the six-step scale${off.length ? " (off: " + off.map(([px, el]) => `${px}px ${el}`).join(", ") + ")" : ""}${offKnown.length ? ", apart from the known ones below" : ""}`);
    if (offKnown.length) out.push(`note ${tag}: known off-scale sizes, fixed on branch ${known.fix}: ${offKnown.map(([px, el]) => `${px}px ${el}`).join(", ")}`);
    if (m.cards) {
      check(m.cardOk === m.cards, `${tag}: every card has the shadow, no border and 16px corners (${m.cardOk}/${m.cards})`);
      check(c.dark ? m.cardShadow.includes("255, 255, 255") : m.cardShadow.includes("20, 30, 50"), `${tag}: the card shadow is the ${c.dark ? "dark" : "light"} one`);
    }
    check(m.wide <= 1, `${tag}: no sideways scroll`);
    check(!failed.length, `${tag}: no failed request on luchit.app${failed.length ? ": " + [...new Set(failed)].slice(0, 6).join("; ") : ""}`);
    check(!errs.length, `${tag}: no page error${errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""}`);
    out.push(`     ${tag}: loaded faces: ${m.faces}`);
    await ctx.close();
  }
}
await b.close();
console.log(out.join("\n")); console.log(bad ? `\n${bad} check(s) failed` : "\nall checks passed");
process.exit(bad ? 1 : 0);
