// The upgrade a phone goes through (round 2 of the product audit, 25.12.2026; run by hand only): the store's version is installed and used by its
// screens (upgrade-walk.cjs), its background check sends what is due, then the new version is installed over it, as Google Play does. Then:
//   - the background check runs before the app is opened, and once more after: nothing already told is told again
//   - the new version is opened (first with no network) and everything the person had is looked for on its screens; what the phone keeps is compared key by key
//   - a week later the registers learn of a recall that was not fixed and of a new owner: each is told once, and not again the next day
// The registers are made up and answered from this machine: the test builds ask 10.0.2.2:8099 (app-guardian.yml changes the two addresses in SavedCheckWorker).
// Usage, inside the emulator: node upgrade-check.cjs --from <old.apk> --to <new.apk> --out <dir> --label <name>
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), { spawnSync } = require("node:child_process"), { _android: android } = require("playwright"), W = require("./upgrade-walk.cjs");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const FROM = arg("--from"), TO = arg("--to"), OUT = path.resolve(arg("--out") || "upgrade"), LABEL = arg("--label") || "a"; fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const PKG = "com.ddsabag.pratirechev", ACT = `${PKG}/.MainActivity`, DAY = 864e5, sleep = W.wait;
const log = (...a) => console.log(`[${LABEL}]`, ...a), res = { label: LABEL, runs: [], bad: [], notes: [] }, bad = (m) => { res.bad.push(m); log("BAD:", m); };
const adb = (a, t = 120000) => { const r = spawnSync("adb", a, { encoding: "utf8", timeout: t, maxBuffer: 64 << 20 }); return (r.stdout || "") + (r.status ? r.stderr || "" : ""); };
const sh = (c, t) => adb(["shell", c], t).trim();
const p2 = (n) => String(n).padStart(2, "0");
// ---- the made-up registers, for the app's own check
let rows = {}; const asked = [];
const srv = http.createServer((q, r) => {
  const u = decodeURIComponent(q.url); r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
  if (u.includes("settlements.json")) { asked.push("settlements"); return r.end(fs.readFileSync(path.resolve("settlements.json"))); }
  const m = u.match(/resource_id=([0-9a-f]{8})/), pl = u.match(/"(?:mispar_rechev|MISPAR_RECHEV)":"?(\d+)/); asked.push(`${m ? m[1] : "?"}:${pl ? pl[1] : "-"}`); r.end(JSON.stringify(W.answer(q.url, rows)));
});
// ---- the phone
const clock = (ms) => { const d = new Date(ms); sh(`date -u ${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${d.getUTCFullYear()}.00`); };
const today = () => sh("date +%Y-%m-%d_%H:%M_%u_%Z");
const prefs = (f = "saved_alerts") => sh(`cat /data/data/${PKG}/shared_prefs/${f}.xml 2>/dev/null`);
const pref = (k) => (prefs().match(new RegExp(`name="${k}">([^<]*)<`)) || [])[1] || "";
// the person's «no» to usage statistics, where the app keeps it: its own note, the counter's and the crash reports'
const stats = () => { const b = (f, k) => (prefs(f).match(new RegExp(`name="${k}" value="([^"]+)"`)) || [])[1] || "none"; return { app: b("analytics", "on"), counter: b("com.google.android.gms.measurement.prefs", "measurement_enabled"), crashes: b("com.google.firebase.crashlytics", "firebase_crashlytics_collection_enabled") }; };
const statsNo = (x) => x.app === "false" && x.counter === "false" && x.crashes !== "true";   // these builds have no google-services.json (a secret), so no crash reporter: "none"
const marks = () => { const x = prefs(), o = {}; for (const m of x.matchAll(/<set name="([^"]+)">([\s\S]*?)<\/set>/g)) o[m[1]] = [...m[2].matchAll(/<string>([^<]*)</g)].map((y) => y[1]).sort(); for (const m of x.matchAll(/<string name="((?:test|mods)_[^"]+)">([^<]*)</g)) o[m[1]] = m[2]; for (const m of x.matchAll(/<(?:int|boolean) name="([^"]+)" value="([^"]+)"/g)) o[m[1]] = m[2]; return o; };
const notes = () => { const t = sh("dumpsys notification --noredact"), at = t.indexOf("Notification List"), rest = at < 0 ? t : t.slice(at), end = rest.search(/\n\s*(?:mArchive|Lights List|mInterruptionFilter|mDisableNotificationEffects|mMaxPackageEnqueueRate|mSoundNotificationKey|Snoozed|Ranking Config)/), list = end < 0 ? rest : rest.slice(0, end); const out = [];
  for (const rec of list.split(/NotificationRecord\(/).slice(1)) { if (!rec.includes(`pkg=${PKG}`)) continue; const ti = (rec.match(/android\.title=\w* ?\(?([^\n]*)/) || [])[1], tx = (rec.match(/android\.bigText=\w* ?\(?([^\n]*)/) || rec.match(/android\.text=\w* ?\(?([^\n]*)/) || [])[1]; if (ti && !out.some((o) => o[0] === ti)) out.push([ti.replace(/\)$/, ""), (tx || "").replace(/\)$/, "")]); } return out; };
// what the app itself sent: with two up at once Android 15 adds a line of its own that joins them (ranker_group), under the app's name
const sent = () => sh("logcat -d -b events").split("\n").filter((l) => l.includes("notification_enqueue") && l.includes(PKG)), own = (l) => !/ranker_group|AUTOGROUP_SUMMARY/.test(l);
const jobId = () => { const m = sh(`dumpsys jobscheduler | grep -E "^ *JOB .*${PKG}"`).match(/JOB (?:#|([\w.]+):)u[0-9a-z]+\/(\d+):/); return m ? { ns: m[1] || "", id: m[2] } : null; };
const shot = (name) => { const r = spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 30000 }); if (r.stdout && r.stdout.length > 1000) fs.writeFileSync(path.join(OUT, "shots", `${name}.png`), r.stdout); };
// the background check of one day, at half past ten: what it told, what it asked, what it wrote down
async function runDay(name, ms, want) {
  sh("service call notification 1 s16 com.ddsabag.pratirechev i32 0"); clock(ms); await sleep(2500); const old = notes().map((x) => x[0]); if (old.length) log(name, "still shown from before:", JSON.stringify(old)); sh("logcat -b events -c; logcat -c"); asked.length = 0;
  const day = today().slice(0, 10), before = marks(); let j = jobId(); const r = { name, day: today(), job: j ? `${j.ns}/${j.id}` : "none" };
  for (let i = 0; i < 4 && pref("last_run") !== day; i++) { j = jobId(); if (j) r["force" + i] = sh(`cmd jobscheduler run -f ${j.ns ? "-n " + j.ns + " " : ""}${PKG} ${j.id}`); for (let k = 0; k < 20 && pref("last_run") !== day; k++) await sleep(1500); }
  await sleep(9000); r.ran = pref("last_run") === day; r.told = notes().filter((x) => !old.includes(x[0])); { const all = sent(); r.posted = all.filter(own).length; r.bySystem = all.filter((l) => !own(l)).map((l) => l.replace(/^.*notification_enqueue: /, "").slice(0, 200)); } r.asked = [...new Set(asked)].sort(); const after = marks();
  r.wrote = Object.keys(after).filter((k) => JSON.stringify(after[k]) !== JSON.stringify(before[k])).map((k) => `${k}: ${JSON.stringify(before[k])} -> ${JSON.stringify(after[k])}`);
  sh("cmd statusbar expand-notifications"); await sleep(1800); shot(name); sh("cmd statusbar collapse"); await sleep(600);
  res.runs.push(r); log(name, JSON.stringify(r, null, 1));
  if (!r.ran) bad(`${name}: the background check did not run`);
  const told = r.told.map((x) => x[0]).sort();
  if (want.length !== told.length || want.some((w) => !told.some((x) => w.test(x)))) bad(`${name}: told ${JSON.stringify(told)}, expected ${want.map(String).join(" ") || "nothing"}`);
  if (r.posted !== want.length) bad(`${name}: ${r.posted} notifications were sent, expected ${want.length}`);
  if (r.asked.some((x) => x.endsWith(":" + W.B))) bad(`${name}: the car whose bell is off was asked about`);
  return r;
}
let device = null; const net = (on) => { sh(`svc wifi ${on ? "enable" : "disable"}`); sh(`svc data ${on ? "enable" : "disable"}`); }, errs = [];
const online = async () => { for (let i = 0; i < 25; i++) { if (/VALIDATED/.test(sh("dumpsys connectivity | grep -E 'NetworkAgentInfo' | head -4"))) return true; await sleep(1000); } return false; };
// the app opened as a person opens it; the page's own requests answered from the same registers. The network is off until they can be
async function open({ plain = false } = {}) {
  net(false); await sleep(1500); sh(`am force-stop ${PKG}`); sh(`am start -W -n ${ACT}`); let page = null;
  for (let i = 0; i < 40 && !page; i++) {
    if (device) await device.close().catch(() => {}); [device] = await android.devices({ omitDriverInstall: true }); const pid = sh(`pidof ${PKG}`).split(/\s+/)[0], wv = pid && device.webViews().find((w) => w.pkg() === PKG && String(w.pid()) === pid);
    if (wv) { page = await wv.page(); break; } await sleep(1500);
  }
  if (!page) throw new Error("no page of the app");
  page.on("pageerror", (e) => errs.push(e.message.slice(0, 200))); page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.context().route(/^https?:\/\/(?!appassets\.androidplatform\.net\/)/, (r) => (/datastore_search/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(W.answer(r.request().url(), rows)) }) : r.abort("internetdisconnected")));
  await page.waitForSelector("#homeMark, #chead .mini-plate, #carsHead, #alertsHead", { state: "attached", timeout: 30000 }); await sleep(2500);
  if (plain) return page;
  await network(page); return page;
}
async function network(page) { net(true); await online(); for (let i = 0; i < 30 && !(await page.evaluate(() => navigator.onLine)); i++) await sleep(500); await page.evaluate(() => location.replace(location.pathname)); await sleep(1500); await page.waitForSelector("#homeMark", { state: "attached", timeout: 30000 }); await sleep(2500); }
(async () => {
  try {
    await new Promise((ok) => srv.listen(8099, "0.0.0.0", ok));
    adb(["root"]); await sleep(4000); adb(["wait-for-device"]);
    sh("settings put global auto_time 0; settings put global auto_time_zone 0; settings put global hide_error_dialogs 1; cmd alarm set-timezone Asia/Jerusalem"); await sleep(1500);
    res.sdk = +sh("getprop ro.build.version.sdk"); res.webview = (sh("dumpsys webviewupdate").match(/Current WebView package[^\n]*/) || [])[0]; res.zone = today();
    // the story's days: day 0 is tomorrow or the day after, at 10:30 in Israel; a Saturday is passed over, since nothing is sent on it
    const at = (from, n) => { const d = new Date(from + n * DAY); while (d.getUTCDay() === 6) d.setTime(d.getTime() + DAY); return d.getTime(); };
    const now = new Date(), base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8, 30), d0 = at(base, 1), d1 = at(d0, 1), d2 = at(d1, 1), d3 = at(d2, 1), d4 = at(d3, 1), d5 = at(d2, 9), d6 = at(d5, 1), t0 = d0;
    rows = W.registers(t0); clock(d0); await sleep(2000);
    log(adb(["install", FROM], 180000).trim()); if (res.sdk >= 33) sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    let page = await open(); await W.fill(page, { t0, log: (s) => log("filled:", s) }); await sleep(6000); shot("0-old-app");
    const S1 = await W.snap(page); res.from = S1.version; const files = () => sh(`cd /data/data/${PKG}/shared_prefs && ls`).split(/\s+/).filter((f) => /\.xml$/.test(f)); const kept = Object.fromEntries(files().map((f) => [f, sh(`cat /data/data/${PKG}/shared_prefs/${f}`)]));
    res.statsOld = stats(); log("statistics in the old app after the person's no:", JSON.stringify(res.statsOld)); if (!statsNo(res.statsOld)) bad("the old app still counts after the person's no: " + JSON.stringify(res.statsOld));
    sh("input keyevent 3"); await sleep(3000);
    await runDay("1-old-day1", d1, [/טסט|רישיון/, /טיפול/]); await runDay("2-old-day2", d2, [/ביטוח/]);
    // ---- the upgrade, over the old version, with nothing opened
    const before = marks(); log("upgrade:", adb(["install", "-r", TO], 180000).trim()); res.installed = sh(`dumpsys package ${PKG} | grep -E "versionCode|versionName" | head -2`).replace(/\s+/g, " "); await sleep(5000); res.jobAfterUpgrade = JSON.stringify(jobId());
    res.marksAfterUpgrade = JSON.stringify(marks()) === JSON.stringify(before) ? "the same" : "changed";
    if (!jobId()) bad("after the upgrade the background check is not scheduled until the app is opened");
    await runDay("3-new-not-opened", d3, []);
    // ---- the first start of the new version, with no network, then with it
    clock(d3 + 2 * 36e5); page = await open({ plain: true }); shot("4-new-first-start-offline"); const off = await W.seen(page); if (/undefined|NaN|\[object/.test(off)) bad("the first start with no network shows a broken word: " + off.slice(0, 300));
    await network(page); const S2 = await W.snap(page); res.to = S2.version;
    res.found = await W.find(page, { t0, shot: async (n) => shot("5-new-" + n) }); for (const [w, ok, there] of res.found) { log(ok ? "found:" : "LOST:", w, there ? "| " + there : ""); if (!ok) bad(`${w}: ${there}`); }
    await sleep(6000); const S3 = await W.snap(page); res.firstStart = W.compare(S1, S2); res.afterWalk = W.compare(S1, S3); log("kept by the page, first start:", JSON.stringify(res.firstStart, null, 1)); log("after the walk, gone or changed:", JSON.stringify({ gone: res.afterWalk.gone, changed: res.afterWalk.changed }, null, 1)); if (res.firstStart.gone.length || res.afterWalk.gone.length) bad("something the phone kept is gone: " + [...res.firstStart.gone, ...res.afterWalk.gone].join("; "));
    res.statsNew = stats(); log("statistics in the new version:", JSON.stringify(res.statsNew)); if (!statsNo(res.statsNew)) bad("the person's no to statistics did not hold over the upgrade: " + JSON.stringify(res.statsNew));
    for (const [f, x] of Object.entries(kept)) { const y = sh(`cat /data/data/${PKG}/shared_prefs/${f} 2>/dev/null`); if (!y) bad(`the app's own file ${f} is gone`); else if (y !== x && f !== "saved_alerts.xml") res.notes.push(`${f}: ${x.replace(/\s+/g, " ").slice(0, 300)} -> ${y.replace(/\s+/g, " ").slice(0, 300)}`); }
    log("the app's own settings that changed:", JSON.stringify(res.notes, null, 1)); sh("input keyevent 3"); await sleep(3000);
    await runDay("6-new-opened", d4, []);
    rows = W.registers(t0, { recall: true, owner: true }); await runDay("7-new-news", d5, [/ריקול/, /בעלות/]); await runDay("8-new-after-news", d6, []);
    if (errs.length) bad("the page threw: " + [...new Set(errs)].join(" | "));
    const crash = sh(`logcat -b crash -d | grep -c "Process: ${PKG}"`); res.crashes = +crash || 0; if (res.crashes) bad(`the app crashed ${crash} times`);
    res.verdict = res.bad.length ? "NOT_CLEAN" : "CLEAN";
  } catch (e) { res.verdict = "ERROR"; res.error = String((e && e.stack) || e).slice(0, 900); shot("error"); }
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(res, null, 1)); log("VERDICT", res.verdict, res.error || "", res.bad.length ? "\n- " + res.bad.join("\n- ") : ""); if (device) await device.close().catch(() => {}); srv.close(); process.exit(res.verdict === "CLEAN" ? 0 : 1);
})();
