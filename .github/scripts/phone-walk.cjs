// Round 2 of the product audit, item 2 (25.12.2026): what two sentences about the app promise, on an emulator, by presses only. Run by hand, never merged.
//   1. a phone that blocks the app's notifications: the button on the alerts screen opens the phone's settings, and coming back with them allowed is seen by the app
//   2. an ad shared into the app: the car's number is read out of the text, between a telephone, a price, a mileage and a link
// Usage: node phone-walk.cjs --apk <apk> --out <dir> --label <name>   (the same steps for the store's version and for the new one; the registers are made up)
const fs = require("node:fs"), path = require("node:path"), { spawnSync } = require("node:child_process"), { _android: android } = require("playwright"), W = require("./upgrade-walk.cjs");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const APK = arg("--apk"), OUT = path.resolve(arg("--out") || "phone"), LABEL = arg("--label") || "a"; fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const PKG = "com.ddsabag.pratirechev", ACT = `${PKG}/.MainActivity`, sleep = W.wait, res = { label: LABEL, steps: [] };
const say = (what, seen) => { res.steps.push([what, String(seen).slice(0, 400)]); console.log(`[${LABEL}] ${what}: ${String(seen).slice(0, 400)}`); };
const adb = (a, t = 120000) => { const r = spawnSync("adb", a, { encoding: "utf8", timeout: t, maxBuffer: 64 << 20 }); return (r.stdout || "") + (r.status ? r.stderr || "" : ""); }, sh = (c, t) => adb(["shell", c], t).trim();
let nShot = 0; const shot = (name) => { const r = spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 30000 }); if (r.stdout && r.stdout.length > 1000) fs.writeFileSync(path.join(OUT, "shots", `${String(++nShot).padStart(2, "0")}-${name}.png`), r.stdout); };
const API = +sh("getprop ro.build.version.sdk"), top = () => sh("dumpsys activity activities | grep -E 'topResumedActivity|mResumedActivity' | head -2").replace(/\s+/g, " ").replace(/.*?(com\.[\w.]+\/[\w.$]+).*/, "$1");
const nodes = () => { sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1", 40000); return [...sh("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => { const g = (k) => (m[0].match(new RegExp(` ${k}="([^"]*)"`)) || [])[1] || "", b = (m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) || []).slice(1).map(Number); return { text: g("text"), id: g("resource-id"), cls: g("class"), on: g("checked") === "true", x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1 }; }); };
const tap = (n) => { sh(`input tap ${n.x} ${n.y}`); return n; };
const refuse = async (when) => { for (let i = 0; i < 8; i++) { const t = top(); if (/permissioncontroller/i.test(t)) { const n = nodes().find((x) => /deny/.test(x.id)); if (n) { shot(`question-${when}`); tap(n); await sleep(1800); return `the phone asked, and was told no (${n.text || n.id})`; } } await sleep(900); } return "the phone did not ask"; };
const theSwitch = () => nodes().find((x) => /Switch/.test(x.cls) || /switch_widget/.test(x.id));
const nav = (p, n) => p.click(`#bnav [data-nav="${n}"]`);
let device = null; const rows = W.registers(Date.now()), errs = [];
async function attach() { let page = null; for (let i = 0; i < 40 && !page; i++) { if (device) await device.close().catch(() => {}); [device] = await android.devices({ omitDriverInstall: true }); const pid = sh(`pidof ${PKG}`).split(/\s+/)[0], wv = pid && device.webViews().find((w) => w.pkg() === PKG && String(w.pid()) === pid); if (wv) { page = await wv.page(); break; } await sleep(1500); }
  if (!page) throw new Error("no page of the app"); page.on("pageerror", (e) => errs.push(e.message.slice(0, 200))); page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.context().route(/^https?:\/\/(?!appassets\.androidplatform\.net\/)/, (r) => (/datastore_search/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(W.answer(r.request().url(), rows)) }) : r.abort("internetdisconnected")));
  await page.waitForSelector("#homeMark, #chead .mini-plate, #carsHead, #alertsHead", { state: "attached", timeout: 30000 }); await sleep(2500); return page; }
const one = (s) => s.replace(/\s+/g, " ").trim(), alertsText = async (p) => { const t = one(await W.seen(p, "#out")), i = t.indexOf("להתריע על"); return i < 0 ? t.slice(0, 200) : t.slice(i, i + 220); };
const note = (p) => p.evaluate(() => { const b = [...document.querySelectorAll('#out [data-alerts="on"]')].find((e) => e.getClientRects().length), n = b && b.closest(".anote"); return n ? n.innerText.replace(/\s+/g, " ").trim() : ""; });
(async () => {
  let p = null; try {
    adb(["root"]); await sleep(4000); adb(["wait-for-device"]); sh("settings put global hide_error_dialogs 1; cmd locale set-app-locales com.android.settings --locales en-US"); adb(["uninstall", PKG]); say("installed", one(adb(["install", APK])).slice(-60)); say("Android", API);
    sh(`am start -W -n ${ACT}`); p = await attach(); say("version", await p.evaluate(() => (typeof APP_VERSION !== "undefined" ? APP_VERSION : "?")).catch(() => "?"));
    // ---- 1. notifications that the phone blocks
    await W.check(p, W.A); await p.locator('#chead [data-act="save"]').filter({ visible: true }).first().click(); await sleep(2500); shot("saved");
    if (API >= 33) say("after the first save", await refuse("first"));
    else { sh(`am start -a android.settings.APP_NOTIFICATION_SETTINGS --es android.provider.extra.APP_PACKAGE ${PKG}`); await sleep(3500); const s = theSwitch(); if (s && s.on) { tap(s); await sleep(1500); } shot("switched-off-by-hand"); const s2 = theSwitch(); say("the person's switch in the phone's settings", s2 ? (s2.on ? "still on" : "off") : "not found"); sh(`am start -n ${ACT}`); await sleep(2500); }
    await nav(p, "alerts"); await sleep(1200); say("the alerts screen says", await note(p) || "nothing: " + await alertsText(p)); shot("alerts-1");
    // Android 13 on asks by itself, twice at most: the person says no each time. The press after that is the one on a phone that blocks
    let asks = 0; if (API >= 33) for (; asks < 4; asks++) { await p.click('#out [data-alerts="on"]'); await sleep(1500); if (!/permissioncontroller/i.test(top())) break; say(`press ${asks + 1}`, await refuse(`press-${asks + 1}`)); await sleep(1800); say("the alerts screen says now", await note(p) || "nothing: " + await alertsText(p)); shot(`alerts-after-no-${asks + 1}`); }
    if (API >= 33) { say("the phone asked", `${asks} times, then no more`); if (/com\.android\.settings/.test(top())) { sh("input keyevent 4"); await sleep(2500); } }
    const before = top(); await p.click('#out [data-alerts="on"]').catch((e) => say("the button could not be pressed", e.message.split("\n")[0])); await sleep(4000); const after = top(); shot("after-the-button");
    say("PRESS ON A PHONE THAT BLOCKS", `${before} -> ${after}: ${/com\.android\.settings/.test(after) ? "the phone's settings opened" : "nothing opened"}`); res.opened = /com\.android\.settings/.test(after);
    if (res.opened) { const L = nodes(); say("the page that opened", L.map((x) => x.text).filter(Boolean).slice(0, 12).join(" | ")); const s = L.find((x) => /Switch/.test(x.cls) || /switch_widget/.test(x.id)); if (s && !s.on) { tap(s); await sleep(1800); } shot("switched-on"); sh("input keyevent 4"); await sleep(3000); say("back in the app", top()); say("the alerts screen says at the end", (await note(p)) || "no note: " + await alertsText(p)); res.back = !(await note(p)); shot("alerts-3"); }
    // ---- 2. an ad shared into the app
    const ADS = [["מאזדה 3 שנת 2019 יד שנייה 78,000 ק״מ. לפרטים 050-1234567. מספר רכב 44-444-44", W.A], ["למכירה מאזדה CX-5 2020, מחיר 115,000 ש״ח, מס׳ רישוי: 111-22-233, טלפון 0521234567", W.B], ["https://www.example.co.il/item/7777777 סקודה אוקטביה 33344455 טסט עד 08/2027", W.C], ["שלום, זה הרכב שדיברנו עליו: 44 444 44. נסעתי איתו 68000 קילומטר", W.A], ["מאזדה 3 במצב מצוין, 052-1234567, 89,000 שקלים", ""]]; res.ads = 0;
    for (const [t, want] of ADS) { await nav(p, "search").catch(() => {}); await sleep(700); sh(`am start -a android.intent.action.SEND -t text/plain --es android.intent.extra.TEXT '${t.replace(/'/g, "'\\''")}' -n ${ACT}`); await sleep(5500);
      const got = await p.evaluate(() => { const m = document.querySelector("#chead .mini-plate"); return document.body.dataset.screen === "car" && m && m.getClientRects().length ? m.innerText.replace(/\D/g, "") : ""; }), ok = got === want; if (ok) res.ads++; say(`${ok ? "ok" : "WRONG"} shared «${t.slice(0, 60)}…»`, `opened ${got || "no car"}, expected ${want || "no car"}${got ? "" : "; the screen says: " + one(await W.seen(p, "body")).slice(0, 160)}`); shot("shared"); }
    const CLIPS = [["מספר רכב 44-444-44, טלפון 050-1234567, מחיר 45,000 ₪", W.A], ["מספר\u00a0רכב 111\u00a022\u00a0233", W.B], ["333–44–455", W.C], ["https://luchit.app/#4444444", W.A], ["\u200f33344455\u200f תודה", W.C], ["קוד האימות שלך הוא 482913", ""], ["מאזדה 3 2018, 62,000 ₪, 050-1234567", ""]]; res.clips = 0;
    for (const [t, want] of CLIPS) { await nav(p, "search").catch(() => {}); await sleep(700); await p.evaluate(() => { const f = document.querySelector("#plate"); f.value = ""; f.dispatchEvent(new Event("input", { bubbles: true })); }); await p.evaluate((x) => window.AndroidApp.copy(x), t); await sleep(1200); await p.click("#pastePlate").catch(() => {}); await sleep(700);
      const got = (await p.inputValue("#plate")).replace(/\D/g, ""), ok = got === want; if (ok) res.clips++; say(`${ok ? "ok" : "WRONG"} copied and pasted «${t.slice(0, 50)}»`, `the field holds ${got || "nothing"}, expected ${want || "nothing"}`); }
    say("pasted texts read right", `${res.clips} of ${CLIPS.length}`);
    say("ads read right", `${res.ads} of ${ADS.length}`); if (errs.length) say("errors in the page", errs.slice(0, 4).join(" ; "));
  } catch (e) { say("the walk stopped", e.message.split("\n").slice(0, 3).join(" | ")); shot("stopped"); }
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(res, null, 1)); if (device) await device.close().catch(() => {}); process.exit(0);
})();
