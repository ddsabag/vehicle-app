// Nightly in the App guardian (since 7.11.2026; first a one-off of 5.11 for the CEO thread): does a real notification reach the phone from the saved-car check?
// The app (qa build of main) gets a saved car with an insurance document that expires in 5 days and a service due in 3 days (both checked
// on the phone, no registry needed), the background check is forced to run, and the phone's notification list is read. Then the phone is
// restarted and the check must still be scheduled and run. The sample car's plate only (7654321): both alerts come from the phone's own dates. Before all that (since 1.41.1), the
// phone's own question about alerts and its settings page for the app (asking()), and a yes-or-no window of the page (yesNo()).
// Usage: node alerts-check.cjs app.apk out.json (exit 1 unless ALERT_SHOWN)
const { _android: android } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs");
// the device clock for a forced run: n days ahead, moved to a weekday the worker sends on (Sunday to Thursday; Friday after 14 and Saturday are quiet)
const sendDay = (n) => { const x = new Date(); x.setUTCDate(x.getUTCDate() + n); let days = n; while ([5, 6].includes(x.getUTCDay())) { x.setUTCDate(x.getUTCDate() + 1); days++; }
  const p = (v) => String(v).padStart(2, "0"); return { days, clock: `${p(x.getUTCMonth() + 1)}${p(x.getUTCDate())}1030${x.getUTCFullYear()}.00` }; };
const [APK, OUT] = process.argv.slice(2);
const PKG = "com.ddsabag.pratirechev", ACT = `${PKG}/.MainActivity`, PLATE = "7654321";
const adb = (a, t = 120000) => execFileSync("adb", a, { encoding: "utf8", timeout: t, stdio: ["ignore", "pipe", "pipe"] });
const sh = (c) => { try { return adb(["shell", c]).trim(); } catch (e) { return String(e.stdout || "") + String(e.stderr || ""); } };
const lastRun = () => (sh(`run-as ${PKG} sh -c 'cat shared_prefs/saved_alerts.xml' 2>/dev/null`).match(/name="last_run">([^<]*)</) || [])[1] || "";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let device;
async function page(timeout = 60000) {
  const t0 = Date.now();
  for (;;) {
    if (device) await device.close().catch(() => {});
    [device] = await android.devices({ omitDriverInstall: true });
    const pid = sh(`pidof ${PKG}`).split(/\s+/)[0];
    const wv = pid && device.webViews().find((w) => w.pkg() === PKG && String(w.pid()) === pid);
    if (wv) { const p = await wv.page(); await p.waitForFunction(() => document.readyState === "complete", null, { timeout: 20000 }); await sleep(3000); return p; }
    if (Date.now() - t0 > timeout) throw new Error("no WebView of the app");
    await sleep(1500);
  }
}
// Android 14+ files WorkManager's jobs under a namespace ("JOB #u0a209/androidx.work.systemjobscheduler/0"), and `run` needs it (-n)
const jobs = () => sh(`dumpsys jobscheduler | grep -E "^ *JOB .*${PKG}"`);
const jobsRaw = () => sh(`dumpsys jobscheduler | grep -E "JOB |namespace" | grep -i -E "pratirechev|androidx.work" | head -20`);
const jobId = () => { const m = jobs().match(/JOB (?:#|([\w.]+):)u[0-9a-z]+\/(\d+):/); return m ? { ns: m[1] || "", id: m[2] } : null; };
const notes = () => sh(`dumpsys notification --noredact | grep -A40 "pkg=${PKG}" | grep -E "android.title=|android.text=" `);
// the check's first run is set for 10:00 the next morning (UTC on this emulator) and every 8 hours after; WorkManager will not run a periodic
// job before its time even when JobScheduler is forced, so the phone's clock is moved to the day and hour first (root on a google_apis image)
// The phone's own automatic time can put the clock back a moment later (27.12.2026, API 35: the job was forced at the hour of the test itself, before
// its time, and the run told of an alert that never came): it is switched off, and the clock is read back until it stands on the day that was asked for
async function force(res, tag, when) {
  sh("settings put global auto_time 0; settings put global auto_time_zone 0");
  const day = when.slice(0, 4) + when.slice(8, 12), moved = () => sh("date -u +%m%d%Y") === day;
  for (let i = 0; i < 4; i++) { sh(`date -u ${when}`); await sleep(3000); if (moved()) break; await sleep(3000); }
  res[tag + "_clock"] = sh("date -u"); if (!moved()) res.clockStuck = tag;
  const j = jobId(); res[tag + "_job"] = j ? (j.ns ? j.ns + "/" : "") + j.id : "none";
  sh("logcat -c");
  if (j) { res[tag + "_run"] = sh(`cmd jobscheduler run -f ${j.ns ? "-n " + j.ns + " " : ""}${PKG} ${j.id}`); await sleep(60000); }
  res[tag + "_log"] = sh(`logcat -d | grep -E "WM-|SavedCheck|pratirechev" | tail -8`);
  res[tag + "_prefs"] = sh(`run-as ${PKG} cat shared_prefs/saved_alerts.xml`).replace(/<string name="saved">[\s\S]*?<\/string>/, "<saved list kept>").slice(0, 800);
}
// ---- what is on the phone's screen: a tap on the first node whose id or text matches (nothing is waited for longer than about 25 s)
const screenXml = () => { sh("rm -f /sdcard/u.xml; uiautomator dump /sdcard/u.xml >/dev/null 2>&1"); return sh("cat /sdcard/u.xml 2>/dev/null"); };
async function tap(want, tries = 8) {
  let xml = "";
  for (let i = 0; i < tries; i++) {
    xml = screenXml();
    for (const m of xml.matchAll(/<node [^>]*?text="([^"]*)" resource-id="([^"]*)"[^>]*?bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/g))
      if (want.test(m[2]) || want.test(m[1])) { sh(`input tap ${(+m[3] + +m[5]) >> 1} ${(+m[4] + +m[6]) >> 1}`); await sleep(1500); return m[1] || m[2]; }
    await sleep(1500);
  }
  return "";
}
const front = () => (sh("dumpsys activity activities | grep -m1 -E 'topResumedActivity|mResumedActivity'").match(/ ([\w.]+)\/[\w.$]+/) || [])[1] || "nothing";
async function until(f, ms = 12000) { for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(400)) if (await f()) return true; return false; }

// The alerts as a person meets them on a new phone. Android 13 on: the app is not allowed anything yet, so it says "off"; the phone's question is
// refused once and can be asked again ("off"), refused twice and only the phone's settings are left ("blocked"). Every Android: the button
// "להגדרות" opens the phone's page for the app, its switch changes the state, and on the way back the page is told
async function asking(p, sdk) {
  const seen = [], bad = [], state = () => p.evaluate(() => window.AndroidApp.alertsState()), told = () => p.evaluate(() => window.__told.join());
  const is = async (what, want, f = state) => { let got = ""; await until(async () => (got = await f()) === want); seen.push(`${what}: ${got}`); if (got !== want) bad.push(`${what}: ${got || "nothing"} instead of ${want}`); };
  await p.evaluate(() => { window.__told = []; const f = window.onAlertsPermission; window.onAlertsPermission = (ok) => { window.__told.push(ok); f(ok); }; });
  const toSettings = async (label) => {
    await p.evaluate(() => window.AndroidApp.alertSettings());
    if (!await until(() => /settings/.test(front()))) return bad.push(`${label}: the phone's settings did not open (${front()} is in front)`);
    if (!await tap(/switch_bar|switch_widget|switchWidget|main_switch/)) bad.push(`${label}: no switch found on the phone's page`);
    sh("input keyevent 4"); await until(() => front() === PKG);
  };
  if (sdk >= 33) {
    await is("a new phone", "off");
    for (const [i, after] of [[1, "off"], [2, "blocked"]]) {
      await p.evaluate(() => window.AndroidApp.setAlerts(true));
      if (!await tap(/permission_deny/)) { bad.push(`question ${i}: the phone did not ask`); break; }
      await is(`told after refusal ${i}`, Array(i).fill("false").join(), told); await is(`after refusal ${i}`, after);
    }
    await toSettings("on again"); await is("switched on in the settings", "on"); await is("told on the way back", "false,false,true", told);
  } else {
    await is("a new phone", "on");
    await toSettings("off"); await is("switched off in the settings", "blocked"); await is("told on the way back", "false", told);
    await toSettings("on again"); await is("switched on in the settings", "on"); await is("told on the way back again", "false,true", told);
  }
  return { seen, bad };
}
// a yes-or-no question of the page: the app's own window, with no address in it, and each of its two buttons gives its answer
async function yesNo(p) {
  const seen = [], bad = [], keep = () => {};
  p.on("dialog", keep);   // left alone: the phone's window answers it
  for (const [button, want] of [["אישור", true], ["ביטול", false]]) {
    await p.evaluate(() => { window.__yes = undefined; setTimeout(() => { window.__yes = confirm("למחוק את הרשומה מהתיק?"); }, 50); });
    await sleep(1500);
    const xml = screenXml();
    if (!xml.includes("למחוק את הרשומה מהתיק?")) { bad.push(`"${button}": the question is not on the screen`); sh("input keyevent 4"); continue; }
    if (/appassets|https?:\/\//.test(xml)) bad.push(`"${button}": the window shows the page's address`);
    const hit = await tap(new RegExp(`^${button}$`), 3);
    const got = await Promise.race([p.evaluate(() => window.__yes), sleep(8000).then(() => "no answer")]);
    seen.push(`${button}: ${got}`); if (!hit || got !== want) bad.push(`"${button}": ${hit ? `gave ${got}` : "no such button"}`);
  }
  p.off("dialog", keep);
  return { seen, bad };
}
(async () => {
  const res = {};
  try {
    try { adb(["root"]); await sleep(4000); adb(["wait-for-device"]); } catch {}
    res.phoneTime = sh("date");
    try { adb(["uninstall", PKG]); } catch {}
    // adb root restarts the phone's adb service, and "device offline" can follow for a few seconds (11.11.2026, API 35): three tries
    for (let i = 0; ; i++) { try { adb(["wait-for-device"], 120000); adb(["install", APK]); break; } catch (e) { if (i === 2) throw e; await sleep(10000); } }
    const sdk = +sh("getprop ro.build.version.sdk"); res.sdk = sdk;
    sh(`am start -W -n ${ACT}`); let p = await page();
    try { res.asking = await asking(p, sdk); } catch (e) { res.asking = { bad: [String(e && e.message || e).slice(0, 300)] }; }
    try { res.yesNo = await yesNo(p); } catch (e) { res.yesNo = { bad: [String(e && e.message || e).slice(0, 300)] }; }
    // the rest of the check needs the alerts allowed, whatever came out of the two above (a grant does not restart the app)
    if (sdk >= 33) sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    sh(`am force-stop ${PKG}`); sh(`am start -W -n ${ACT}`); p = await page();
    res.seed = await p.evaluate((plate) => {
      const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.toISOString().slice(0, 10); };
      localStorage.setItem("savedVehicles", JSON.stringify([{ plate, title: "רכב לדוגמה", sub: "", at: Date.now(), reg: "active", active: true, events: [] }]));
      localStorage.setItem("docExp", JSON.stringify([{ id: 1, plate, cat: "ביטוח", exp: d(5) }]));
      try { syncSaved(JSON.parse(localStorage.getItem("savedVehicles"))); } catch (e) { return "syncSaved failed: " + e.message; }
      return { kinds: (typeof ALERT_KINDS !== "undefined" ? ALERT_KINDS.map((k) => k[0] + (alertPrefs()[k[0]] === false ? ":off" : ":on")) : "?"), plan: typeof plan === "function" ? plan() : "?", alerts: typeof alertSet === "function" ? alertSet() : "?", insuranceExp: d(5) };
    }, PLATE);
    await sleep(15000);   // localStorage and the app's own list reach the disk
    res.jobsAfterSave = jobs() || "none";
    res.jobsRaw = jobsRaw();
    res.wmDb = sh(`run-as ${PKG} ls -la databases no_backup files 2>&1 | head -20`);
    res.appLog = sh(`logcat -d --pid=$(pidof ${PKG}) | grep -v -E "chromium|cr_|Choreographer|OpenGL|EGL|gralloc|HWUI|ViewRootImpl|InputMethod|ImeTracker|InsetsController" | tail -40`);
    res.jobCount = sh(`dumpsys jobscheduler | grep -c ${PKG}`);
    res.jobLines = sh(`dumpsys jobscheduler | grep ${PKG} | grep -v -E "::|Package|uid" | head -12`);
    res.notificationsEnabled = sh(`cmd notification allowed_listeners >/dev/null; dumpsys notification | grep -c "${PKG}"`);
    const t1 = sendDay(1), t2 = sendDay(t1.days + 3);   // the next sending weekday at 10:30 UTC (12:30 or 13:30 Israel), then one at least 3 days later
    await force(res, "run1", t1.clock);
    res.notesAfterRun1 = notes() || "none";
    // a restart of the phone: WorkManager must schedule the check again on its own
    sh("cmd notification cancel_all 2>/dev/null; true");
    adb(["reboot"]); await sleep(15000); adb(["wait-for-device"], 300000);
    for (let i = 0; i < 60 && sh("getprop sys.boot_completed") !== "1"; i++) await sleep(3000);
    await sleep(20000);
    try { adb(["root"]); await sleep(4000); adb(["wait-for-device"]); } catch {}
    // a phone that starts again wakes the app once (WorkManager's RescheduleReceiver on BOOT_COMPLETED); on Android 12 a run forced before
    // that came to nothing on two nights (the app's standby bucket was still NEVER), so the wait is for that start, as on a real phone
    for (let i = 0; i < 40 && !sh(`pidof ${PKG}`); i++) await sleep(3000);
    res.pidAfterReboot = sh(`pidof ${PKG}`) || "none"; res.bucketAfterReboot = sh(`am get-standby-bucket ${PKG}`);
    // the emulator files an app opened from adb as never used (bucket 50, NEVER), where Android 12 may hold even a forced job; a person who
    // saved a car opened the app by hand, so the test puts it in RARE, the lowest bucket a real user's app reaches (jobs still run daily)
    sh(`am set-standby-bucket ${PKG} rare`); res.bucketForTest = sh(`am get-standby-bucket ${PKG}`);
    res.jobsAfterReboot = jobs() || "none";
    const before = lastRun();
    await force(res, "run2", t2.clock);   // after the restart the check must run again on its own schedule (last_run moves)
    // after a cold boot the forced run can wait in JobScheduler's queue (11.11.2026 on Android 12: "Running job [FORCED]" and no WorkManager
    // line for 90 s, two nights running). So the check is watched for up to 4 minutes, forced again each minute, and the job's own state is
    // kept: a run that never starts in that time is a real gap; a run that starts late is the emulator being busy after the boot
    for (let i = 0; i < 4 && lastRun() === before; i++) {
      res["run2_wait" + i] = sh(`dumpsys jobscheduler | grep -A30 -E "JOB .*${PKG}" | grep -i -E "Pending|Ready|Unsatisfied|Satisfied|enqueue|Required|Running|act=|Last" | head -12`);
      await force(res, "run2_" + (i + 1), t2.clock); res.run2Retries = i + 1; res["run2_pid" + i] = sh(`pidof ${PKG}`) || "none";
    }
    res.jobState = sh(`dumpsys jobscheduler | grep -A40 -E "JOB .*${PKG}" | head -45`);
    res.sysLog = sh(`logcat -d -b all | grep -i -E "pratirechev|JobServiceContext" | tail -15`);
    res.ranAfterReboot = lastRun() !== before && lastRun() !== "";
    res.notesAfterRun2 = notes() || "none";
    res.prefsFile = sh(`run-as ${PKG} sh -c 'cat shared_prefs/saved_alerts.xml' 2>&1 | grep -v '"saved"' | head -30`);
    res.verdict = res.clockStuck ? "CLOCK_DID_NOT_MOVE" : !/ביטוח/.test(res.notesAfterRun1) ? "NO_ALERT" : !res.ranAfterReboot ? "NO_RUN_AFTER_REBOOT" : res.asking.bad.length ? "ASKING_BROKEN" : res.yesNo.bad.length ? "YES_NO_BROKEN" : "ALERT_SHOWN";
  } catch (e) { res.verdict = "ERROR"; res.error = String(e && e.stack || e).slice(0, 600); }
  fs.writeFileSync(OUT, JSON.stringify(res, null, 1)); console.log(JSON.stringify(res, null, 1));
  if (device) await device.close().catch(() => {});
  process.exit(res.verdict === "ALERT_SHOWN" ? 0 : 1);
})();
