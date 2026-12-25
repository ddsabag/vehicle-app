// Round 2 of the product audit (25.12.2026): «the phone checks the saved cars only while the alerts are allowed», on an emulator. Run by hand, never merged.
// One saved car, whose licence ends in 26 days. Day 1: the phone does not allow this app's notifications; the background check is made to run and what it
// asked the registers about is written down (the test builds ask this machine). Day 2: the person allows them; the same again. Same steps for both versions.
// Usage: node bg-check.cjs --apk <apk> --out <dir> --label <name>
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), { spawnSync } = require("node:child_process"), { _android: android } = require("playwright"), W = require("./upgrade-walk.cjs");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const APK = arg("--apk"), OUT = path.resolve(arg("--out") || "phone"), LABEL = arg("--label") || "a"; fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const PKG = "com.ddsabag.pratirechev", ACT = `${PKG}/.MainActivity`, DAY = 864e5, sleep = W.wait, res = { label: LABEL, steps: [], days: [] };
const say = (what, seen) => { const s = typeof seen === "string" ? seen : JSON.stringify(seen); res.steps.push([what, s.slice(0, 900)]); console.log(`[${LABEL}] ${what}: ${s.slice(0, 900)}`); };
const adb = (a, t = 120000) => { const r = spawnSync("adb", a, { encoding: "utf8", timeout: t, maxBuffer: 64 << 20 }); return (r.stdout || "") + (r.status ? r.stderr || "" : ""); }, sh = (c, t) => adb(["shell", c], t).trim();
let nShot = 0; const shot = (name) => { const r = spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 30000 }); if (r.stdout && r.stdout.length > 1000) fs.writeFileSync(path.join(OUT, "shots", `${String(++nShot).padStart(2, "0")}-${name}.png`), r.stdout); };
const p2 = (n) => String(n).padStart(2, "0"), clock = (ms) => { const d = new Date(ms); sh(`date -u ${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${d.getUTCFullYear()}.00`); };
let rows = {}; const asked = [];
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url); r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
  if (u.includes("settlements.json")) { asked.push("settlements"); return r.end(fs.readFileSync(path.resolve("settlements.json"))); }
  const m = u.match(/resource_id=([0-9a-f]{8})/), pl = u.match(/"(?:mispar_rechev|MISPAR_RECHEV)":"?(\d+)/); asked.push(`${m ? m[1] : "?"}:${pl ? pl[1] : "-"}`); r.end(JSON.stringify(W.answer(q.url, rows))); });
const pref = (k) => (sh(`cat /data/data/${PKG}/shared_prefs/saved_alerts.xml 2>/dev/null`).match(new RegExp(`name="${k}">([^<]*)<`)) || [])[1] || "";
const jobId = () => { const m = sh(`dumpsys jobscheduler | grep -E "^ *JOB .*${PKG}"`).match(/JOB (?:#|([\w.]+):)u[0-9a-z]+\/(\d+):/); return m ? { ns: m[1] || "", id: m[2] } : null; };
const allowed = () => { const t = sh(`dumpsys notification | grep -E "AppSettings: ${PKG} "`); return { line: t.replace(/\s+/g, " ").slice(0, 200), permission: sh(`dumpsys package ${PKG} | grep -E "POST_NOTIFICATIONS: granted"`).replace(/\s+/g, " ").slice(0, 160) }; };
const told = () => sh("logcat -d -b events").split("\n").filter((l) => l.includes("notification_enqueue") && l.includes(PKG) && !/ranker_group|AUTOGROUP_SUMMARY/.test(l)).length;
const titles = () => [...sh("dumpsys notification --noredact").matchAll(/NotificationRecord\(([\s\S]*?)(?=NotificationRecord\(|$)/g)].filter((m) => m[1].includes(`pkg=${PKG}`)).map((m) => (m[1].match(/android\.title=\w* ?\(?([^\n)]*)/) || [])[1]).filter(Boolean);
// the check runs once a day between the sending hours; WorkManager says in the phone's log when a run ended. A run that ends at once writes no day
async function runDay(name, ms) {
  clock(ms); await sleep(2500); sh("logcat -b events -c; logcat -c"); asked.length = 0; const r = { name, day: sh("date +%Y-%m-%d_%H:%M_%u"), lastRunBefore: pref("last_run"), force: [] }; let ended = "";
  for (let i = 0; i < 4 && !ended; i++) { const j = jobId(); if (!j) { r.force.push("no job"); await sleep(3000); continue; } r.force.push(sh(`cmd jobscheduler run -f ${j.ns ? "-n " + j.ns + " " : ""}${PKG} ${j.id}`).slice(0, 80));
    for (let k = 0; k < 20 && !ended; k++) { await sleep(1500); ended = sh(`logcat -d | grep -E "WM-WorkerWrapper.*Worker result" | tail -1`); } }
  await sleep(9000); r.ended = ended.replace(/\s+/g, " ").replace(/^.*?WM-/, "WM-").slice(0, 220); r.asked = [...new Set(asked)].sort(); r.aboutTheSavedCar = asked.filter((x) => x.endsWith(":" + W.A)).length; r.lastRunAfter = pref("last_run"); r.sent = told(); r.titles = titles(); res.days.push(r); say(name, r); return r;
}
const nodes = () => { sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1", 40000); return [...sh("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => { const g = (k) => (m[0].match(new RegExp(` ${k}="([^"]*)"`)) || [])[1] || "", b = (m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) || []).slice(1).map(Number); return { id: g("resource-id"), cls: g("class"), on: g("checked") === "true", x: (b[0] + b[2]) >> 1, y: (b[1] + b[3]) >> 1 }; }); };
const theSwitch = () => nodes().find((x) => /Switch/.test(x.cls) || /switch_widget/.test(x.id));
// the app's own switch in the phone's settings, pressed by hand. Returns what it shows afterwards
async function setSwitch(on) { sh(`am start -a android.settings.APP_NOTIFICATION_SETTINGS --es android.provider.extra.APP_PACKAGE ${PKG}`); await sleep(3500); let s = theSwitch(); for (let i = 0; i < 4 && (!s || s.on !== on); i++) { if (s) sh(`input tap ${s.x} ${s.y}`); await sleep(1800); s = theSwitch(); } shot(on ? "allowed-by-hand" : "refused-by-hand"); sh("input keyevent 3"); await sleep(1500); return s ? (s.on ? "on" : "off") : "not found"; }
let device = null;
async function open() {
  sh(`am start -W -n ${ACT}`); let page = null;
  for (let i = 0; i < 40 && !page; i++) { if (device) await device.close().catch(() => {}); [device] = await android.devices({ omitDriverInstall: true }); const pid = sh(`pidof ${PKG}`).split(/\s+/)[0], wv = pid && device.webViews().find((w) => w.pkg() === PKG && String(w.pid()) === pid); if (wv) { page = await wv.page(); break; } await sleep(1500); }
  if (!page) throw new Error("no page of the app"); page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.context().route(/^https?:\/\/(?!appassets\.androidplatform\.net\/)/, (r) => (/datastore_search/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(W.answer(r.request().url(), rows)) }) : r.abort("internetdisconnected")));
  await page.waitForSelector("#homeMark, #chead .mini-plate, #carsHead, #alertsHead", { state: "attached", timeout: 30000 }); await sleep(2500); return page;
}
(async () => {
  try {
    await new Promise((ok) => srv.listen(8099, "0.0.0.0", ok)); adb(["root"]); await sleep(4000); adb(["wait-for-device"]);
    sh("settings put global auto_time 0; settings put global auto_time_zone 0; settings put global hide_error_dialogs 1; cmd alarm set-timezone Asia/Jerusalem; cmd locale set-app-locales com.android.settings --locales en-US"); await sleep(1500);
    const API = +sh("getprop ro.build.version.sdk"); say("Android", String(API));
    const at = (from, n) => { const d = new Date(from + n * DAY); while (d.getUTCDay() === 6) d.setTime(d.getTime() + DAY); return d.getTime(); };   // a Saturday is passed over: nothing is sent on it
    const now = new Date(), base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8, 30), d0 = at(base, 1), d1 = at(d0, 1), d2 = at(d1, 1), d3 = at(d2, 1);
    rows = W.registers(d0); clock(d0); await sleep(2000); adb(["uninstall", PKG]); say("installed", adb(["install", APK], 180000).trim().slice(-60));
    // Android 13 on: the person already said no twice, so the phone does not ask any more (that is what "user-fixed" is). Android 12: the app's switch, by hand
    if (API >= 33) say("the permission", sh(`pm revoke ${PKG} android.permission.POST_NOTIFICATIONS; pm set-permission-flags ${PKG} android.permission.POST_NOTIFICATIONS user-fixed`) || "refused for good"); else say("the app's switch in the phone's settings", await setSwitch(false));
    const p = await open(); say("version", await p.evaluate(() => (typeof APP_VERSION !== "undefined" ? APP_VERSION : "?")).catch(() => "?"));
    await W.check(p, W.A); await p.locator('#chead [data-act="save"]').filter({ visible: true }).first().click(); await sleep(6000); shot("saved"); say("notifications of the app, day 1", allowed()); say("the saved list reached the app", String(pref("saved").includes(W.A)));
    sh("input keyevent 3"); await sleep(3000);
    const a = await runDay("day 1, alerts refused", d1);
    if (API >= 33) { sh(`pm clear-permission-flags ${PKG} android.permission.POST_NOTIFICATIONS user-fixed; pm grant ${PKG} android.permission.POST_NOTIFICATIONS`); say("the permission now", "granted"); } else say("the app's switch now", await setSwitch(true));
    await sleep(3000); say("notifications of the app, day 2", allowed());
    if (!jobId()) { say("the check is not scheduled", "the app is opened once"); await open(); await sleep(5000); sh("input keyevent 3"); await sleep(3000); }
    const b = await runDay("day 2, alerts allowed", d2); shot("day-2"); sh("cmd statusbar expand-notifications"); await sleep(1800); shot("day-2-notices"); sh("cmd statusbar collapse");
    const c = await runDay("day 3, alerts allowed", d3);
    res.verdict = { askedWhileRefused: a.aboutTheSavedCar, wroteTheDayWhileRefused: a.lastRunAfter !== a.lastRunBefore, askedWhenAllowed: b.aboutTheSavedCar + c.aboutTheSavedCar, noticesWhenAllowed: b.sent + c.sent }; say("VERDICT", res.verdict);
  } catch (e) { say("the walk stopped", String((e && e.stack) || e).slice(0, 700)); shot("stopped"); }
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(res, null, 1)); if (device) await device.close().catch(() => {}); srv.close(); process.exit(0);
})();
