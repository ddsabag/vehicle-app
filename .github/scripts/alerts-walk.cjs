// Round 2 of the data audit, item 6 (28.12.2026): one alert of every kind the phone knows, really shown on an emulated phone. Run by hand, never merged.
// Four made-up cars, saved by the screens of the app. Every day of the story the phone's clock is moved, the registers (answered from this machine, made up)
// say something new, the background check is made to run, and what the phone then shows is read from the phone itself: title, text and the line of a locked screen.
// Built on bg-check.cjs of the product audit. Usage: node alerts-walk.cjs --apk <apk> --out <dir> --label <name>
const fs = require("node:fs"), path = require("node:path"), http = require("node:http"), { spawnSync } = require("node:child_process"), { _android: android } = require("playwright"), W = require("./upgrade-walk.cjs");
const arg = (k) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : null; };
const APK = arg("--apk"), OUT = path.resolve(arg("--out") || "phone"), LABEL = arg("--label") || "a"; fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
const PKG = "com.ddsabag.pratirechev", ACT = `${PKG}/.MainActivity`, DAY = 864e5, sleep = W.wait, res = { label: LABEL, steps: [], days: [] };
const say = (what, seen) => { const s = typeof seen === "string" ? seen : JSON.stringify(seen); res.steps.push([what, s.slice(0, 2400)]); console.log(`[${LABEL}] ${what}: ${s.slice(0, 2400)}`); };
const adb = (a, t = 120000) => { const r = spawnSync("adb", a, { encoding: "utf8", timeout: t, maxBuffer: 64 << 20 }); return (r.stdout || "") + (r.status ? r.stderr || "" : ""); }, sh = (c, t) => adb(["shell", c], t).trim();
let nShot = 0; const shot = (name) => { const r = spawnSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 64 << 20, timeout: 30000 }); if (r.stdout && r.stdout.length > 1000) fs.writeFileSync(path.join(OUT, "shots", `${String(++nShot).padStart(2, "0")}-${name}.png`), r.stdout); };
const p2 = (n) => String(n).padStart(2, "0"), clock = (ms) => { const d = new Date(ms); sh(`date -u ${p2(d.getUTCMonth() + 1)}${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}${d.getUTCFullYear()}.00`); };
const ymd = (ms) => { const d = new Date(ms); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`; }, ym = (ms, back = 0) => { const d = new Date(ms); d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() - back); return `${d.getUTCFullYear()}-${d.getUTCMonth() + 1}`; };
const A = "4444444", B = "55566655", C = "8888888", D = "77766677";   // a private car of 2019; a new one that pays the fee alone; one of 2004; one before its first test
let rows = {}, stl = { items: [] }; const asked = [];
const answer = (u) => { const a = W.answer(u, rows); if (a.result && a.result.total === 120000) a.result.total = 4202122; return a; };   // the active register's own size: under 3.7 million it counts as half loaded
const srv = http.createServer((q, r) => { const u = decodeURIComponent(q.url); r.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
  if (u.includes("settlements.json")) { asked.push("settlements"); return r.end(JSON.stringify(stl)); }
  const m = u.match(/resource_id=([0-9a-f]{8})/), pl = u.match(/"(?:mispar_rechev|MISPAR_RECHEV)":"?(\d+)/); asked.push(`${m ? m[1] : "?"}:${pl ? pl[1] : "-"}`); r.end(JSON.stringify(answer(q.url))); });
const xml = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#10;/g, "\n").replace(/&amp;/g, "&");
const pref = (k) => xml((sh(`cat /data/data/${PKG}/shared_prefs/saved_alerts.xml 2>/dev/null`).match(new RegExp(`name="${k}">([^<]*)<`)) || [])[1] || "");
const jobId = () => { const m = sh(`dumpsys jobscheduler | grep -E "^ *JOB .*${PKG}"`).match(/JOB (?:#|([\w.]+):)u[0-9a-z]+\/(\d+):/); return m ? { ns: m[1] || "", id: m[2] } : null; };
// what stands in the phone's own list of notices for this app: title, the long text, and the version for a locked screen
const notices = () => [...sh("dumpsys notification --noredact").matchAll(/NotificationRecord\(([\s\S]*?)(?=\n\s*NotificationRecord\(|\n\s*mSoundNotificationKey|$)/g)].filter((m) => m[1].includes(`pkg=${PKG}`)).map((m) => {
  const g = (k) => ((m[1].match(new RegExp(`android\\.${k}=(.*)`)) || [])[1] || "").trim().replace(/^\w+ \(/, "").replace(/\)$/, ""), key = (m[1].match(/id=(-?\d+)/) || [])[1] || ""; return { id: key, title: g("title"), text: g("bigText") || g("text"), locked: /vis=PRIVATE/.test(m[1]) ? "private" : (m[1].match(/vis=\w+/) || [""])[0] }; }).filter((x) => x.title);
let shown = new Map();
async function runDay(name, ms, want) {
  clock(ms); await sleep(2500); sh("logcat -b events -c; logcat -c"); asked.length = 0; const r = { name, day: sh("date +%Y-%m-%d_%H:%M_%u"), force: [] }; let ended = "";
  for (let i = 0; i < 5 && !ended; i++) { const j = jobId(); if (!j) { r.force.push("no job"); await sleep(3000); continue; } r.force.push(sh(`cmd jobscheduler run -f ${j.ns ? "-n " + j.ns + " " : ""}${PKG} ${j.id}`).slice(0, 80));
    for (let k = 0; k < 24 && !ended; k++) { await sleep(1500); ended = sh(`logcat -d | grep -E "WM-WorkerWrapper.*Worker result" | tail -1`); } }
  await sleep(6000); r.ended = ended.replace(/\s+/g, " ").replace(/^.*?WM-/, "WM-").slice(0, 160); r.asked = asked.length; r.lastRun = pref("last_run");
  const now = notices(), fresh = now.filter((x) => { const k = x.title + "|" + x.text; return shown.get(x.id) !== k; }); shown = new Map(now.map((x) => [x.id, x.title + "|" + x.text]));
  r.got = fresh; r.want = want.map(String); r.missing = want.filter((w) => !fresh.some((x) => w.test(x.title + " | " + x.text))).map(String); r.extra = fresh.filter((x) => !want.some((w) => w.test(x.title + " | " + x.text))).map((x) => x.title);
  sh("cmd statusbar expand-notifications"); await sleep(1800); shot(name.replace(/[^a-z0-9]+/gi, "-")); sh("cmd statusbar collapse"); await sleep(800); r.ok = !r.missing.length && !r.extra.length; res.days.push(r); say(`${r.ok ? "OK  " : "FAIL"} ${name}`, r); return r;
}
let device = null;
async function open() {
  sh(`am start -W -n ${ACT}`); let page = null;
  for (let i = 0; i < 40 && !page; i++) { if (device) await device.close().catch(() => {}); [device] = await android.devices({ omitDriverInstall: true }); const pid = sh(`pidof ${PKG}`).split(/\s+/)[0], wv = pid && device.webViews().find((w) => w.pkg() === PKG && String(w.pid()) === pid); if (wv) { page = await wv.page(); break; } await sleep(1500); }
  if (!page) throw new Error("no page of the app"); page.on("dialog", (d) => d.dismiss().catch(() => {}));
  await page.context().route(/^https?:\/\/(?!appassets\.androidplatform\.net\/)/, (r) => (/datastore_search/.test(r.request().url()) ? r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(answer(r.request().url())) }) : r.abort("internetdisconnected")));
  await page.waitForSelector("#homeMark, #chead .mini-plate, #carsHead, #alertsHead", { state: "attached", timeout: 30000 }); await sleep(2500); return page;
}
(async () => {
  try {
    await new Promise((ok) => srv.listen(8099, "0.0.0.0", ok)); adb(["root"]); await sleep(4000); adb(["wait-for-device"]);
    sh("settings put global auto_time 0; settings put global auto_time_zone 0; settings put global hide_error_dialogs 1; cmd alarm set-timezone Asia/Jerusalem"); await sleep(1500);
    const API = +sh("getprop ro.build.version.sdk"); say("Android", String(API));
    const at = (from, n) => { const d = new Date(from + n * DAY); while (d.getUTCDay() === 6) d.setTime(d.getTime() + DAY); return d.getTime(); };   // a Saturday is passed over: nothing is sent on it
    const now = new Date(), base = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), 8, 30), d0 = at(base, 1), d1 = at(d0, 1), d2 = at(d1, 1), d3 = at(d2, 1), d4 = at(d3, 1), d5 = at(d2, 8), d6 = at(d5, 1), d7 = at(d6, 8), d8 = at(d7, 1), d9 = at(d6, 38);
    // ---- the registers of the story
    const R = W.registers(d0), act = R["053cea08"], base1 = act[0], mk = (p, o) => ({ ...base1, mispar_rechev: Number(p), ...o });
    const tB = d6 + 30 * DAY, a = mk(A, { tokef_dt: ymd(d5 + 200 * DAY), mivchan_acharon_dt: ymd(d0 - 330 * DAY) }), b = mk(B, { shnat_yitzur: +ym(tB, 12).split("-")[0], moed_aliya_lakvish: ym(tB, 12), tokef_dt: ymd(tB), mivchan_acharon_dt: "", kinuy_mishari: "YARIS" }),
      c = mk(C, { shnat_yitzur: 2004, moed_aliya_lakvish: "2004-6", tokef_dt: ymd(d7 + 60 * DAY), mivchan_acharon_dt: ymd(d7 - 122 * DAY), kinuy_mishari: "AVENSIS" }), dT = d7 + 28 * DAY, d = mk(D, { shnat_yitzur: +ym(dT, 36).split("-")[0], moed_aliya_lakvish: ym(dT, 36), tokef_dt: ymd(dT), mivchan_acharon_dt: "", kinuy_mishari: "CAMRY" });
    const own = (p, L) => L.map((m, i) => ({ _id: i + 1, mispar_rechev: Number(p), baalut_dt: m, baalut: "פרטי" })), num = (s) => +s.split("-")[0] * 100 + +s.split("-")[1];
    const owners = () => [...own(A, [201905, 202203]), ...own(B, [num(b.moed_aliya_lakvish)]), ...own(D, [num(d.moed_aliya_lakvish)])];
    rows = { "053cea08": [a, b, c, d], "56063a99": [{ ...R["56063a99"][0], mispar_rechev: Number(A) }, ...[b, d].map((x, i) => ({ ...R["56063a99"][0], _id: 2 + i, mispar_rechev: x.mispar_rechev, kilometer_test_aharon: null, rishum_rishon_dt: x.moed_aliya_lakvish.replace(/-(\d)$/, "-0$1") + "-12", mkoriut_nm: "מקורי" }))], bb2355dc: owners(), "36bf1404": [{ _id: 9, MISPAR_RECHEV: 1, RECALL_ID: 1 }] };
    stl = { updated: ymd(d0), checked: ymd(d0), items: [{ id: "other", mk: "מזדה|מאזדה", md: "CX5", y: [2018, 2020], t: "בטענה לדבר אחר", b: "הטבה אחרת", cond: "אושר.", st: "ok", until: ymd(d9 + 300 * DAY), url: "https://luchit.app/" }] };
    clock(d0); await sleep(2000); adb(["uninstall", PKG]); say("installed", adb(["install", APK], 180000).trim().slice(-60)); if (API >= 33) sh(`pm grant ${PKG} android.permission.POST_NOTIFICATIONS`);
    // ---- the four cars, saved by the screens; a service in the car's log and an insurance paper with its last day, written by the page's own functions
    const p = await open(); say("version", await p.evaluate(() => (typeof APP_VERSION !== "undefined" ? APP_VERSION : "?")).catch(() => "?"));
    for (const x of [A, C, D, B]) { await W.check(p, x); await p.locator('#chead [data-act="save"]').filter({ visible: true }).first().click(); await sleep(2500); }
    await p.evaluate(([pl, svc, exp]) => { svcSave(pl, { log: [{ d: svc, type: "טיפול תקופתי", km: 61000 }], meta: { months: 12, km: 15000 } }); docExpSave([{ plate: pl, cat: "ביטוח", exp, id: 1 }]); }, [A, ymd(d6 + 30 * DAY - 365 * DAY), ymd(d5 + 30 * DAY)]); await sleep(3000); shot("saved");
    say("what the phone was given", JSON.parse(pref("saved") || "[]").map((x) => ({ plate: x.plate, title: x.title, alerts: x.alerts, ext: x.ext, svcDue: x.svcDue, t1: x.t1, docs: x.docs, stlCar: !!x.stlCar }))); await device.close().catch(() => {}); device = null;   // the test tool is let go: while it holds the page, the page counts as being in front all the time
    sh("input keyevent 3"); await sleep(3000);
    if (!jobId()) { say("the check is not scheduled", "the app is opened once"); await open(); await sleep(5000); await device.close().catch(() => {}); device = null; sh("input keyevent 3"); await sleep(3000); }
    // ---- the story
    await runDay("day 1 first check, nothing is told", d1, []);
    rows["36bf1404"].push({ _id: 1, MISPAR_RECHEV: Number(A), RECALL_ID: 99901, SUG_RECALL: "ריקול בטיחות", SUG_TAKALA: "בלמים", TEUR_TAKALA: "תקלה לדוגמה", TAARICH_PTICHA: ymd(d2 - 190 * DAY) }); rows.bb2355dc = [...own(A, [201905, 202203, num(ym(d2))]), ...owners().filter((x) => x.mispar_rechev !== Number(A))];
    await runDay("day 2 a recall that was not fixed and a new owner", d2, [/^ריקול שלא תוקן: .*עברה יותר מחצי שנה מהמכתב של היבואן והתיקון לא דווח\. עד שהריקול יתוקן/, /^בעלות חדשה: .*נרשמה לרכב בעלות חדשה\./]);
    a.shnui_zeva_ind = 1; stl.items.unshift({ id: "made-up", mk: "טויוטה", md: "COROLLA", y: [2018, 2020], t: "בטענה לתקלה לדוגמה", b: "בדיקה ותיקון ללא תשלום", cond: "אושר לצורך הבדיקה.", st: "ok", until: ymd(d9 + 300 * DAY), url: "https://luchit.app/" });
    await runDay("day 3 a registered change and a new settlement", d3, [/^נרשם שינוי ברכב: .*נרשם שינוי במבנה, בצבע, בגפ״מ או בצמיגים\./, /^ייתכן שמגיעה הטבה: .*נוסף הסדר פשרה, וייתכן שהוא חל על הרכב: בטענה לתקלה לדוגמה\. הפרטים בדף הרכב\./]);
    await runDay("day 4 nothing new, nothing is told", d4, []);
    a.tokef_dt = ymd(d5 + 26 * DAY);
    await runDay("day 5 a test in 26 days with an open recall, and an insurance paper", d5, [/^הטסט פג בעוד 26 יום: .*תוקף הרישיון עד .*ריקול שלא תוקן.*כדאי לחדש מראש: תשלום האגרה, ואז טסט\./, /^ביטוח פג בעוד 30 יום: .*התוקף שנרשם בתיק הרכב/]);
    await runDay("day 6 a service, and a new car that pays the fee alone", d6, [/^טיפול בעוד כחודש: .*מועד הטיפול הבא לפי תיק הרכב/, /^הרישיון פג בעוד 30 יום: .*השנה לא נדרש טסט, רק תשלום האגרה\./]);
    await runDay("day 7 an old car 60 days before, and a first test", d7, [/^הטסט פג בעוד 60 יום: .*אישור ממוסך מורשה שהרכב תקין, והרישיון מתחדש פעמיים בשנה/, /^הרישיון פג בעוד 28 יום: .*ואז הטסט הראשון\./]);
    rows["053cea08"] = [b, c, d]; c.tokef_dt = ymd(d9 + 150 * DAY); d.tokef_dt = ymd(dT + 365 * DAY); d.mivchan_acharon_dt = ymd(d8);
    await runDay("day 8 the car is not in the active register, once: nothing is told", d8, []);
    const d8b = at(d8, 1); await runDay("day 9 not there the second time", d8b, [/^לא במאגר הרכבים הפעילים: .*ייתכן שהרכב ירד מהכביש, וייתכן שנרשם כלא פעיל\./]);
    await runDay("day 10 a licence that ended, and a service that is late", d9, [/^הרישיון פג: .*תוקף הרישיון הסתיים ב-.*עלולה לסכן את הביטוח ולגרור קנס\./, /^הטיפול מתעכב: .*עבר שבוע מהמועד המשוער לטיפול/]);
    // ---- what a person sees then, read from the phone's own screen
    const dump = () => { sh("uiautomator dump /sdcard/ui.xml >/dev/null 2>&1", 60000); return [...sh("cat /sdcard/ui.xml").matchAll(/<node [^>]*>/g)].map((m) => m[0]); }, words = (L) => L.map((n) => xml((n.match(/ text="([^"]+)"/) || n.match(/content-desc="([^"]+)"/) || [])[1] || "")).filter(Boolean).join(" | ");
    const tap = (n) => { const b = n && (n.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) || []).slice(1).map(Number); if (b && b.length) sh(`input tap ${(b[0] + b[2]) >> 1} ${(b[1] + b[3]) >> 1}`); return !!(b && b.length); };
    // the page of the new car was left open on the first day. By the icon the app only comes back to the front: the page has to say what is true today
    sh(`am start -W -n ${ACT}`); await sleep(8000); shot("back-by-the-icon"); const back = words(dump()); say("the app came back by its icon", { says: back.slice(0, 700), today: /הרישיון פג/.test(back), old: /בעוד 4\d יום/.test(back) }); sh("input keyevent 3"); await sleep(3000);
    // one alert of the group is pressed: the car is looked up again and opens on the tab of the alert
    sh("cmd statusbar expand-notifications"); await sleep(2500); const isIt = (n) => /resource-id="android:id\/title"/.test(n) && / text="הרישיון פג: /.test(n); let L = dump(), it = L.find(isIt), how = "a press on the alert";
    for (let k = 0; k < 6 && !it; k++) { const e = L.filter((n) => /resource-id="android:id\/expand_button"/.test(n))[k]; if (!e) break; tap(e); await sleep(2500); L = dump(); it = L.find(isIt); }
    shot("the-group-opened"); if (!it || !tap(it)) { how = "the alert's own intent, sent by hand"; say("the alert was not found on the screen", words(L).slice(0, 900)); sh("cmd statusbar collapse"); sh(`am start -W -n ${ACT} -f 0x24000000 --es plate ${B} --es nkind test`); }
    await sleep(10000); shot("pressed"); say(how, { says: words(dump()).slice(0, 700) });
    const q = await open(); say("the page after it", await q.evaluate(() => ({ plate: typeof current !== "undefined" && current ? current.plate : "", tab: typeof currentTab !== "undefined" ? currentTab : "", readAt: current && new Date(current.readAt).toString().slice(0, 21), now: new Date().toString().slice(0, 21), first: (document.querySelector("#out") || document.body).innerText.replace(/\s+/g, " ").slice(0, 300) })));
    const all = res.days.flatMap((x) => x.got); say("VERDICT", { days: res.days.length, right: res.days.filter((x) => x.ok).length, alerts: all.length, titles: all.map((x) => x.title), lockedPrivate: all.filter((x) => x.locked === "private").length });
  } catch (e) { say("the walk stopped", String((e && e.stack) || e).slice(0, 900)); shot("stopped"); }
  fs.writeFileSync(path.join(OUT, "result.json"), JSON.stringify(res, null, 1)); if (device) await device.close().catch(() => {}); srv.close(); process.exit(0);
})();
