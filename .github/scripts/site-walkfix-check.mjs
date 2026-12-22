// One-off live check after the walk fixes of 22.12.2026 (product/walk-fixes): the transfer card says «בדיקה חלקית» while the model's recall
// list did not load, a removed car keeps its nickname and the removal offers «ביטול», the tables have their own class (no footer style above
// them), and the car header's words show only where their pill does. One car page only: the project's real-data example car 38548003, opened
// once with the model catalogue out of reach (about a dozen ministry requests); the table is built by the page's own function with the example
// plates, asking nobody. It prints pass/fail lines and no plate. Run: inspect.yml, script=site-walkfix-check.mjs.
import { chromium } from "playwright";
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/"), MOCK = process.env.LOCAL_MOCK === "1", PLATE = MOCK ? "4444444" : "38548003";
const out = []; let bad = 0;
const check = (ok, what) => { out.push(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const get = async p => { const r = await fetch(SITE + p + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } }); return { s: r.status, t: r.ok ? await r.text() : "" }; };

// 1. the files: the published page and its script carry the new pieces
const home = await get("");
check(home.s === 200, `/: HTTP ${home.s}`);
const src = (home.t.match(/<script src="\/(app\.[0-9a-f]+\.js)"/) || [])[1], js = src ? await get(src) : { s: 200, t: home.t };
check(js.s === 200, `/: the page script answers (${src ? "app.<hash>.js" : "inline"}, HTTP ${js.s})`);
check(js.t.includes("XFER_IN") && js.t.includes("רשימת הריקולים לדגם לא נטענה עכשיו") && js.t.includes("המאגרים שנוגעים להעברה ענו"), "/: the transfer check's new rows and summary are in the script");
check(js.t.includes("savedKept") && js.t.includes("unsavedSnack"), "/: the kept nickname and the undo are in the script");
check(js.t.includes('<table class="dtab">') && !/<table class="ft[" ]/.test(js.t), "/: the tables are built with class dtab, none with ft");
const css = home.t + (js.t || "");
check(css.includes(".dtab{") && css.includes(".chead .ch-b[data-act=share]:has(.ch-l) .ch-l{display:inline}"), "/: the page's style has the dtab rules and the header word rule with :has");

// 2. the browser: the website at phone width, one car, the catalogue out of reach for the whole visit
const b = await chromium.launch();
const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: "he-IL" });
await ctx.addInitScript(() => { try { if (!sessionStorage.getItem("seeded")) { localStorage.clear(); localStorage.setItem("analyticsOff", "1"); localStorage.setItem("homeSheet", "1"); sessionStorage.setItem("seeded", "1"); } } catch {} });
await ctx.route(/google-analytics\.com|googletagmanager\.com|doubleclick\.net/, r => r.abort());
await ctx.route(/raw\.githubusercontent\.com\/ddsabag\/vehicle-app\/catalog-data\//, r => r.abort());
if (MOCK) {   // a local try of this script only: the registry answers a made-up car for the example plate 4444444
  const iso = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) + "T00:00:00"; };
  const CAR = { _id: 2, mispar_rechev: 4444444, tozeret_cd: 1014, tozeret_nm: "בי ווי די סין", kinuy_mishari: "ATTO 3", degem_nm: "SC2E", degem_cd: 1, shnat_yitzur: 2023, tzeva_rechev: "לבן", sug_delek_nm: "חשמל", tokef_dt: iso(300), mivchan_acharon_dt: iso(-60), moed_aliya_lakvish: "2023-4", baalut: "פרטי", misgeret: "LGXCE4CB0P0000000" };
  await ctx.route(/data\.gov\.il/, r => { const u = decodeURIComponent(r.request().url()), m = u.match(/(\d{7,8})/), recs = m && m[1] === "4444444" && u.includes("053cea08") ? [CAR] : [];
    return r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify({ success: true, result: { records: /[?&]limit=0\b/.test(u) ? [] : recs, total: recs.length } }) }); });
}
const page = await ctx.newPage(); const errs = [], failed = [];
page.on("pageerror", e => errs.push(e.message.slice(0, 120)));
page.on("response", r => { const u = r.url(); if (u.startsWith(SITE) && r.status() >= 400) failed.push(`${r.status()} ${u.replace(SITE, "/").slice(0, 60)}`); });
try {
  await page.goto(SITE + "?plate=" + PLATE + "&rc=" + Date.now(), { waitUntil: "load" });
  await page.waitForSelector("#chead .mini-plate", { timeout: 40000 }); await page.waitForTimeout(1500);

  // 2a. the transfer card while the model's recall list did not load: never «לא נמצא חסם»; with no open recall of the car's own, the row says why
  await page.locator('[data-tab="buy"]').filter({ visible: true }).first().click({ timeout: 8000 });
  await page.waitForSelector(".buyer-card .xfer", { timeout: 10000 }); await page.waitForTimeout(400);
  const n = await page.evaluate(() => { const x = document.querySelector(".buyer-card .xfer"), l = x && x.querySelector(".qsec small"), D = current;
    return { label: l ? l.textContent.trim() : "", row: !!x && x.textContent.includes("רשימת הריקולים לדגם לא נטענה"), unknown: !!D.modelRecallsUnknown, own: (D.recalls || []).length, recallUnknown: !!D.recallUnknown }; });
  check(n.unknown, `car: the model's recall list counts as not loaded (${n.unknown ? "yes" : "no"})`);
  check(n.label && n.label !== "לא נמצא חסם", `car: transfer card summary «${n.label}», not «לא נמצא חסם»`);
  check(n.own || n.recallUnknown || n.row, `car: the row about the model's recall list ${n.row ? "is shown" : n.own || n.recallUnknown ? "is not needed (the car's own recall row stands first)" : "is missing"}`);

  // 2b. the nickname: save, name it, remove (snack with «ביטול»), undo, remove again, wait for the snack to go, save again
  const star = async () => { await page.locator("#chead .ch-b.star").click(); await page.waitForTimeout(500); };
  const saved = () => page.evaluate(() => { const l = JSON.parse(localStorage.getItem("savedVehicles") || "[]"); return l.length ? { nick: l[0].nick || "" } : null; });
  await star();
  check(!!(await saved()), "nickname: the star saved the car");
  await page.evaluate(() => { const l = store.get("savedVehicles"); if (l[0]) { l[0].nick = "בדיקה חיה"; store.set("savedVehicles", l); } renderResult(); });
  await page.waitForTimeout(800);
  await star();
  const sn = await page.evaluate(() => { const s = document.querySelector("#snack"); return s ? s.textContent : ""; });
  const kept = await page.evaluate(p => { try { return (JSON.parse(localStorage.getItem("savedKept") || "{}")[p] || {}).nick || ""; } catch { return ""; } }, PLATE);
  check(sn.includes("הוסר מהרכבים שלי") && sn.includes("ביטול") && kept === "בדיקה חיה", `nickname: removal shows «ביטול» (${sn ? "yes" : "no snack"}), the nickname is kept (${kept ? "yes" : "no"})`);
  await page.locator('#snack [data-s="go"]').click(); await page.waitForTimeout(600);
  const u = await saved();
  check(!!u && u.nick === "בדיקה חיה", `nickname: «ביטול» put the car back with its nickname (${u ? (u.nick ? "named" : "no nickname") : "not saved"})`);
  await star(); await page.waitForTimeout(6800);
  const gone = await page.evaluate(() => !document.querySelector("#snack"));
  await star();
  const again = await saved();
  check(gone && !!again && again.nick === "בדיקה חיה", `nickname: after the snack went away (${gone ? "yes" : "no"}) the car saved again with its nickname (${again ? (again.nick ? "named" : "no nickname") : "not saved"})`);

  // 2c. the my-cars table, built by the page's own function for the two example plates, has no footer style
  const t = await page.evaluate(() => {
    const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10); };
    const it = (plate, title, tk, r) => ({ plate, title, sub: "2023", at: 1, reg: "active", tokef: day(tk), mivchan: day(tk - 365), recalls: r, checked: 1, owners: 1, active: true, events: [], alerts: true });
    const box = document.createElement("div"); box.innerHTML = carsTable([it("7654321", "סקודה OCTAVIA", 45, 1), it("4444444", "BYD ATTO 3", 300, 0)]); document.querySelector("main").appendChild(box);
    const tb = box.querySelector("table"), cs = tb ? getComputedStyle(tb) : null;
    const r = tb ? { cls: tb.className, mt: cs.marginTop, bt: cs.borderTopStyle, pad: cs.paddingTop } : null; box.remove(); return r;
  });
  check(!!t && t.cls === "dtab" && t.mt === "0px" && t.bt === "none" && t.pad === "0px", `tables: class ${t ? t.cls : "-"}, margin-top ${t ? t.mt : "-"}, top border ${t ? t.bt : "-"}, padding-top ${t ? t.pad : "-"}`);

  // 2d. the header: the words show on this engine; with every :has rule removed (as an older engine drops them) they are hidden
  const h = await page.evaluate(() => { const e = document.querySelector("#chead .ch-b[data-act=share]"), l = e && e.querySelector(".ch-l");
    return { share: l ? getComputedStyle(l).display : "-", w: e ? Math.round(e.getBoundingClientRect().width) : 0 }; });
  check(h.share !== "none" && h.w > 44, `car header: «שיתוף» shown beside its icon (width ${h.w})`);
  const old = await page.evaluate(() => {
    const strip = list => { for (let i = list.cssRules.length - 1; i >= 0; i--) { const r = list.cssRules[i]; if (r.selectorText != null) { if (r.selectorText.includes(":has(")) list.deleteRule(i); } else if (r.cssRules) strip(r); } };
    for (const s of document.styleSheets) { try { strip(s); } catch {} }
    const d = s => { const e = document.querySelector(s); return e ? getComputedStyle(e).display : "-"; };
    return { share: d("#chead .ch-b[data-act=share] .ch-l"), star: d("#chead .ch-b.star .ch-l") };
  });
  check(old.share === "none" && old.star === "none", `car header without :has(): words hidden (share ${old.share}, save ${old.star})`);
} catch (e) { check(false, "the run stopped: " + String(e.message || e).replace(/\d{7,8}/g, "<plate>").slice(0, 120)); }
check(!failed.length, `no failed request on the site${failed.length ? ": " + failed.slice(0, 4).join("; ") : ""}`);
check(!errs.length, `no page error${errs.length ? ": " + errs.slice(0, 3).join("; ").replace(/\d{7,8}/g, "<plate>") : ""}`);
await b.close();
for (const l of out) console.log(l);
console.log(bad ? `${bad} FAILED` : `all ${out.length} passed`);
process.exit(bad ? 1 : 0);
