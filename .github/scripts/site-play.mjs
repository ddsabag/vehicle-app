// Audit 24.12.2026 (play): the Android app that is live on Google Play (1.41.0, page of commit 57818eb2, minified as android.yml builds it) run in app mode at
// its own origin against the real luchit.app, raw.githubusercontent.com and data.gov.il, first with the site's models.json as it is today, then with the one
// that the branch data/model-list-fields builds. Prints counts, model names and PASS/FAIL: never a plate, a business number or an importer's name.
// PLAY_PARTS: files,build,live,cand,car,main (run 51540058470), chips,promises (by default). Local try-out: PLAY_LOCAL=<folder with the answers> (see the audit's notes), never on a runner.
import fs from "node:fs";
import path from "node:path";
import { execSync } from "node:child_process";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), { chromium } = require("playwright");
const LOCAL = process.env.PLAY_LOCAL || "", APP = "57818eb2e42f651ae5e03dfcbba47f214ee4b3e4", BRANCH = "data/model-list-fields", T = "/tmp/play";
const PARTS = (process.env.PLAY_PARTS || "chips,promises").split(","), ORIGIN = "https://appassets.androidplatform.net";
const sh = (c, o = {}) => execSync(c, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 28, ...o });
const FILES = ["models.json", "modelstats.json", "trim-fix.json", "settlements.json", "fuel.json", "market.json", "experiments.json"];
const res = []; const say = (ok, what, more = "") => { res.push(ok); console.log(`${ok ? "PASS" : "FAIL"}  ${what}${more ? "  | " + more : ""}`); };
fs.mkdirSync(T, { recursive: true });

// ---- the packaged page
const APK = LOCAL ? path.join(LOCAL, "apk") : path.join(T, "apk");
if (!LOCAL) {
  const root = process.cwd();
  sh(`git fetch -q --depth 1 origin ${APP} && rm -rf ${APK} && mkdir -p ${APK} && git archive ${APP} index.html market.json modelstats.json models.json settlements.json lib .github/scripts/obfuscate.mjs android/app/src/main/java/com/ddsabag/pratirechev/MainActivity.java | tar -x -C ${APK}`, { cwd: root });
  sh(`mkdir -p ${T}/min && cd ${T}/min && npm init -y >/dev/null && npm i --ignore-scripts --no-audit --no-fund terser@5.51.2 >/dev/null 2>&1 && ln -sfn ${T}/min/node_modules ${APK}/.github/scripts/node_modules && node ${APK}/.github/scripts/obfuscate.mjs && mv ${APK}/android/build-web/index.html ${APK}/index.html`);
}
const BRIDGE = [...fs.readFileSync(path.join(APK, "android/app/src/main/java/com/ddsabag/pratirechev/MainActivity.java"), "utf8").matchAll(/@JavascriptInterface\s+public\s+[\w<>[\]]+\s+(\w+)\s*\(/g)].map(m => m[1]);
console.log(`the packaged page: ${fs.statSync(path.join(APK, "index.html")).size} bytes, ${(fs.readFileSync(path.join(APK, "index.html"), "utf8").match(/APP_VERSION\s*=\s*"([^"]+)"/) || [])[1]}, bridge of ${BRIDGE.length} calls`);

// ---- 1. the files as a phone gets them
if (PARTS.includes("files") && !LOCAL) {
  const main = sh("git ls-remote origin refs/heads/main").slice(0, 40);
  sh(`git fetch -q --depth 1 origin ${main}`);
  for (const f of FILES) {
    const r = await fetch("https://luchit.app/" + f, { headers: { Origin: ORIGIN, "user-agent": "Mozilla/5.0 (Linux; Android 14; wv)" } }), body = Buffer.from(await r.arrayBuffer());
    const repo = execSync(`git show ${main}:${f}`, { maxBuffer: 1 << 28 }); let json = true; try { JSON.parse(body); } catch { json = false; }
    say(r.status === 200 && r.headers.get("access-control-allow-origin") === "*" && json && body.equals(repo), f, `${r.status}, allow-origin ${r.headers.get("access-control-allow-origin")}, ${r.headers.get("content-type")}, cache ${r.headers.get("cache-control")}, etag ${r.headers.get("etag") ? "yes" : "no"}, ${body.length} bytes, same as main: ${body.equals(repo)}`);
  }
  for (const p of ["privacy.html", "accessibility/", "terms/", "business/", ".well-known/assetlinks.json"]) { const r = await fetch("https://luchit.app/" + p, { redirect: "manual" }); say(r.status === 200, p, String(r.status) + " " + r.headers.get("content-type")); }
}

// ---- 2. tomorrow's list, built from the registers as models.yml will build it
let CAND = LOCAL ? path.join(LOCAL, "site-cand/models.json") : "";
if (PARTS.includes("build") && !LOCAL) {
  sh(`git fetch -q --depth 1 origin ${BRANCH} && rm -rf ${T}/cand && mkdir -p ${T}/cand && git archive FETCH_HEAD .github/scripts models.json | tar -x -C ${T}/cand`);
  const head = sh("git rev-parse FETCH_HEAD").slice(0, 8); let ok = true, log = "";
  try { log = sh("node .github/scripts/models.mjs", { cwd: `${T}/cand`, timeout: 900000 }); } catch (e) { ok = false; log = String(e.stdout || "") + String(e.stderr || ""); }
  CAND = `${T}/cand/out/models.json`; ok = ok && fs.existsSync(CAND);
  const rows = ok ? JSON.parse(fs.readFileSync(CAND, "utf8")).rows : [], fu = {}, len = {}; for (const r of rows) { len[r.length] = (len[r.length] || 0) + 1; for (const x of String(r[6] || "").split("|").filter(Boolean)) fu[x[0]] = (fu[x[0]] || 0) + 1; }
  say(ok, `the list of ${BRANCH} (${head}) builds and passes its own gate`, `${rows.length} names, ${new Set(rows.map(r => r[0])).size} makers, row lengths ${JSON.stringify(len)}, fuels ${JSON.stringify(fu)}`);
  if (!ok) console.log(log.split("\n").filter(l => /::error|::warning|skipped|not written/.test(l)).slice(0, 6).join("\n"));
}

// ---- 3. the app
const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
const PACKED = p => p === "index.html" || /^(market|modelstats|models|settlements)\.json$/.test(p) || p.startsWith("lib/");
const browser = await chromium.launch();
async function open(o = {}) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 780 }, isMobile: true, hasTouch: true, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block", colorScheme: "light",
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.0.0 Mobile Safari/537.36" });
  const log = { err: [], miss: new Set(), hosts: {} };
  if (LOCAL) await (await import(path.join(LOCAL, "local-net.mjs"))).net(ctx, LOCAL, o);
  await ctx.route(ORIGIN + "/**", r => { const u = new URL(r.request().url()), p = decodeURIComponent(u.pathname).replace(/^\/assets\//, ""), f = path.join(o.apk || APK, p);
    if (!PACKED(p) || !fs.existsSync(f)) { log.miss.add(u.pathname); return r.fulfill({ status: 404, body: "" }); } return r.fulfill({ status: 200, contentType: MIME[path.extname(f)] || "application/octet-stream", body: fs.readFileSync(f) }); });
  if (o.models) await ctx.route("https://luchit.app/models.json", r => r.fulfill({ status: 200, contentType: "application/json; charset=utf-8", headers: { "access-control-allow-origin": "*" }, body: fs.readFileSync(o.models) }));
  await ctx.addInitScript(({ bridge }) => { if (location.host !== "appassets.androidplatform.net") return; window.__calls = [];
    window.AndroidApp = Object.fromEntries(bridge.map(n => [n, (...a) => { window.__calls.push(n); return n === "alertsState" ? "on" : n === "readClipboard" ? "" : n === "savedCopy" ? "[]" : n === "systemDark" ? false : undefined; }]));
    try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("theme", "light"); } catch {} }, { bridge: BRIDGE });
  const page = await ctx.newPage(); page.on("pageerror", e => log.err.push(e.message.slice(0, 160)));
  page.on("response", r => { try { const u = new URL(r.url()); if (u.host === "luchit.app") log.hosts[u.pathname] = r.status(); } catch {} });
  await page.goto(ORIGIN + "/assets/index.html"); await page.waitForSelector("#homeMark", { state: "attached", timeout: 30000 });
  return { ctx, page, log };
}
const nap = ms => new Promise(r => setTimeout(r, ms));
// one question typed in the app's model search: what the list says at once, and what stands once the ministry answered
async function ask(page, q) {
  await page.evaluate(() => { mGroups = []; const m = document.querySelector("#mq"); m.value = ""; m.dispatchEvent(new Event("input", { bubbles: true })); });
  await page.fill("#mq", q);
  let first = null; const t0 = Date.now();
  for (;;) { const s = await page.evaluate(() => ({ msg: document.querySelector("#compareMsg").textContent, n: mGroups.length, inst: mGroups.some(g => g.instant), rows: [...document.querySelectorAll("#mres [data-mg]")].map(b => b.innerText.replace(/\s+/g, " ").trim()), all: mGroups.map(g => g.make + " " + g.model + (g.price ? " " + g.price : "")) }));
    if (!first && s.n) first = s; if (Date.now() - t0 > 900 && !/מחפשים/.test(s.msg)) return { first, last: s, ms: Date.now() - t0 }; if (Date.now() - t0 > 40000) return { first, last: s, ms: 40000 }; await nap(150); }
}
const Q = ["קורולה", "טוסון", "קיה ספורטאז'", "ספורטאז'", "סטוניק", "קיה סורנטו", "קיה נירו", "EV9", "ארקנה", "אקורד", "הונדה אקורד", "מוסטנג", "פורד אקספלורר", "RAV4", "לקסוס TX350", "לקסוס NX", "JAECOO 7", "אומודה 5", "טיגו 7 pro", "גולף", "ב מ וו X5", "BYD ATTO 3", "טסלה מודל Y", "שברולט סוברבן", "ג'יפ רנגלר", "GMC SIERRA", "קאדילק אסקלייד", "דודג' ראם", "מאזדה 3", "סקודה אוקטביה", "קיה", "לקסוס", "טסלה", "מאזדה", "מזדה", "רנגלר", "זזזזז"];
const CHIPS = ["טויוטה", "יונדאי", "קיה", "סקודה", "מאזדה", "טסלה", "שברולט", "מיצובישי", "סוזוקי", "ניסאן", "פולקסווגן", "רנו"];
const F = ["היברידי עד 150 אלף", "היברידי עד 200 אלף", "SUV חשמלי עד 250 אלף", "חשמלי עד 150 אלף", "טויוטה עד 100 אלף", "טויוטה עד 200 אלף", "קיה עד 150 אלף", "משפחתי עד 150 אלף", "דיזל עד 200 אלף", "הצ'בק עד 100 אלף", "מיניוואן עד 300 אלף", "SUV עד 100 אלף"];
const answers = {};
async function journey(tag, models) {
  const { ctx, page, log } = await open({ models }); console.log(`\n== 1.41.0 with ${tag}`);
  await nap(6000);
  const start = await page.evaluate(async () => { await loadModelIndex(); await loadModelStats(); await loadSettlements(); await loadTrimFix(); return { idx: (MODELIDX || []).length, ms: MSTATS ? Object.keys(MSTATS.m).length : 0, stl: SETTLEMENTS.length, trim: Object.keys(TRIM_FIX_MORE).length, fuel: !!(fuelLive && fuelLive.petrol95 > 0 && fuelLive.diesel > 0), fuelMonth: fuelLive && fuelLive.month, exp: !!localStorage.getItem("exp_cfg") }; });
  say(start.idx > 5000 && start.ms > 500 && start.stl > 20 && start.trim > 10 && start.fuel && start.exp, "the seven files are read", JSON.stringify(start));
  await page.click("#out [data-act=compareHome]"); await page.waitForSelector("#mq", { state: "visible" });
  const a = answers[tag] = {};
  for (const q of [...Q, ...F]) { const r = await ask(page, q); a[q] = r; const l = r.last.all; console.log(`  «${q}» ${l.length} models${r.first && r.first.inst ? ` (at once ${r.first.all.length})` : ""}: ${l.slice(0, 6).join(", ")}${r.last.msg ? " | " + r.last.msg : ""}`); }
  say(Q.slice(0, -1).every(q => a[q].last.n > 0) && F.slice(0, -1).every(q => a[q].last.n > 0), "every question but the nonsense one and «SUV up to 100» has an answer", [...Q.slice(0, -1), ...F.slice(0, -1)].filter(q => !a[q].last.n).join(", "));
  say(a["זזזזז"].last.n === 0, "a word that is no model finds nothing");
  const sheet = () => page.evaluate(() => { if (document.querySelector("#compareSheet").hidden) { cmp = []; renderCompare(); openCompare("search"); } });
  // the maker chips under the empty search field
  const chips = {}; for (const m of CHIPS) { await sheet(); await page.fill("#mq", ""); await nap(400); await page.click(`#mquick [data-maker="${m}"]`); const t0 = Date.now(); for (;;) { await nap(400); const s = await page.evaluate(() => ({ msg: document.querySelector("#compareMsg").textContent, n: mGroups.length, mk: [...new Set(mGroups.map(g => g.make))] })); if ((Date.now() - t0 > 1500 && !/מחפשים/.test(s.msg)) || Date.now() - t0 > 40000) { chips[m] = s; break; } } }
  say(CHIPS.every(m => chips[m].n > 0), "every maker chip lists models", Object.entries(chips).map(([m, s]) => `${m} ${s.n}${s.n ? "" : " (" + s.msg + ")"}`).join(", "));
  // models that are not in the static catalogue: the ministry's search has to open them. Then two models side by side
  const pick = async (q, want, keep) => { if (!keep) await sheet(); const r = await ask(page, q); const i = await page.evaluate(w => { const i = mGroups.findIndex(g => (g.make + " " + g.model).includes(w)); return i < 0 && mGroups.length ? 0 : i; }, want); if (i < 0) return null;
    if (await page.evaluate(() => !document.querySelector("#mres [data-mg]"))) return null; await page.evaluate(i => { if (!document.querySelector(`#mres [data-mg="${i}"]`)) { const m = document.querySelector("#mres [data-more]"); if (m) m.click(); } }, i); await page.click(`#mres [data-mg="${i}"]`);
    try { await page.waitForFunction(() => document.querySelector("#mres [data-mi]") || document.querySelector("#compareSheet").hidden, null, { timeout: 45000 }); } catch { return { failed: await page.evaluate(() => document.querySelector("#compareMsg").textContent) }; }
    return page.evaluate(() => ({ closed: document.querySelector("#compareSheet").hidden, head: (document.querySelector("#mres .mhead b") || {}).textContent, year: mYear, versions: document.querySelectorAll("#mres [data-mi]").length, own: /היבואן הרשמי/.test(document.querySelector("#mres").innerText) })); };
  for (const [q, w] of [["לקסוס TX350", "TX350"], ["לקסוס TX500", "TX500"], ["A3 35 SB", "A3 35"], ["RANGE ROVER P530", "P530"], ["CORVETTE SPYDER", "SPYDER"], ["קיה סטוניק", "STONIC"], ["קיה ספורטאז'", "SPORTAGE"], ["פורד מוסטנג", "MUSTANG"], ["הונדה אקורד", "ACCORD"], ["טסלה מודל Y", "MODEL Y"]]) { const r = await pick(q, w); say(!!r && !r.failed && (r.versions > 0 || r.closed), `«${q}» opens in the picker`, JSON.stringify(r)); await nap(2500); }
  await page.evaluate(() => { cmp = []; renderCompare(); openCompare("search"); });
  for (const [q, w] of [["קורולה", "COROLLA"], ["טוסון", "TUCSON"]]) { const r = await pick(q, w, true); if (r && !r.closed && r.versions) { await page.click("#mres [data-mi]"); await page.waitForFunction(() => document.querySelector("#compareSheet").hidden, null, { timeout: 45000 }).catch(() => {}); } if (q === "קורולה") await page.evaluate(() => openCompare()); }
  await nap(9000);
  const c = await page.evaluate(() => { for (const b of document.querySelectorAll("#out .cmp-sec button[aria-expanded=false]")) cmpOpen.add(b.dataset.sec); renderCompare(); return { cols: cmp.map(D => D.kind + ":" + D.title + " " + D.sub), rows: document.querySelectorAll("#out .cmp-k").length, price: cmp.map(D => D.cost && D.cost.newPrice), sim: simList.map(g => g.make + " " + g.model), txt: /undefined|NaN|\[object/.test(document.querySelector("#out").innerText) }; });
  say(c.cols.length === 2 && c.rows > 10 && !c.txt && c.price.every(p => p > 50000), "two models side by side", JSON.stringify(c)); answers[tag].cmp = c;
  // the market screen, and the calculators that read the fuel price
  await page.evaluate(() => { cmp = []; openMarket(); }); await nap(5000);
  const m = await page.evaluate(() => { const t = document.querySelector("#out").innerText; return { len: t.length, bad: /undefined|NaN|\[object|לא הצלחנו|שגיאה/.test(t), rows: document.querySelectorAll("#out .row, #out tr, #out li").length }; });
  say(m.len > 300 && !m.bad, "the market screen draws", JSON.stringify(m));
  say(!log.err.length, "no script error", [...new Set(log.err)].slice(0, 3).join(" ; ")); say(Object.values(log.hosts).every(s => s === 200 || s === 304), "every request to luchit.app answered", JSON.stringify(log.hosts)); console.log("  asked of the package and not there:", [...log.miss].join(", ") || "nothing");
  await ctx.close();
}
if (PARTS.includes("live")) await journey("today's list", LOCAL ? path.join(LOCAL, "site-main/models.json") : "");
if (PARTS.includes("cand") && CAND && fs.existsSync(CAND)) {
  await journey("tomorrow's list", CAND);
  const A = answers["today's list"], B = answers["tomorrow's list"];
  if (A) { console.log("\n== where the two answers differ"); let n = 0; for (const q of [...Q, ...F]) { const x = A[q].last.all, y = B[q].last.all; if (x.join() === y.join()) continue; n++; const gone = x.filter(s => !y.includes(s)), more = y.filter(s => !x.includes(s)); console.log(`  «${q}» ${x.length} -> ${y.length}${gone.length ? " | gone: " + gone.slice(0, 12).join(", ") : ""}${more.length ? " | new: " + more.slice(0, 12).join(", ") : ""}${!gone.length && !more.length ? " | another order" : ""}`); } console.log(`  ${n} of ${Q.length + F.length} questions`); console.log("  similar models:", JSON.stringify(A.cmp.sim) === JSON.stringify(B.cmp.sim) ? "the same" : JSON.stringify(A.cmp.sim) + " -> " + JSON.stringify(B.cmp.sim)); }
}
// ---- 4. the car page of the app's test car: PASS and FAIL only, nothing of the car itself
if (PARTS.includes("car")) {
  const { ctx, page, log } = await open({ models: CAND && fs.existsSync(CAND) && PARTS.includes("cand") ? CAND : "" }); console.log("\n== the car page, the app's test car"); await nap(5000);
  await page.fill("#plate", LOCAL ? "7654321" : "38548003"); await page.click("#go");
  const ok = await page.waitForFunction(() => typeof current === "object" && current && !current.offline && !current.notFound && document.body.dataset.screen === "car" && current.cost, null, { timeout: 60000 }).then(() => true, () => false); say(ok, "the car page opens");
  if (ok) { await nap(7000); const r = await page.evaluate(() => { const D = current, t = document.querySelector("#out").innerText; return { recalls: D.recallUnknown !== true && D.modelRecallsUnknown !== true, listPrice: !!(D.cost && D.cost.newPrice > 0), value: !!(D.cost && D.cost.valueLow > 0 && D.cost.valueHigh > D.cost.valueLow), fuelYear: !!(D.cost && D.cost.fuelYear > 0), cohort: !!msCohort(D), stl: Array.isArray(settlementsFor(D)), noJunk: !/undefined|NaN|\[object/.test(t), errs: (D.errs || []).length }; });
    for (const [k, v] of Object.entries(r)) if (k !== "errs") say(v, "car page: " + k); console.log("  registers that did not answer:", r.errs); }
  say(!log.err.length, "car page: no script error", [...new Set(log.err)].slice(0, 3).map(s => s.replace(/\d{5,8}/g, "#")).join(" ; ")); await ctx.close();
}
// ---- 5. the same questions on main's own page (the site's, and the next app's until it changes): is a fault of 1.41.0 still there
if (PARTS.includes("main")) {
  const { ctx, page } = await open({ apk: LOCAL ? process.cwd() : process.cwd() }); console.log("\n== main's page in the app, today's list"); await nap(4000); await page.evaluate(() => { cmp = []; renderCompare(); openCompare("search"); });
  for (const q of ["ג'יפ רנגלר", "רנגלר", "טסלה", "מאזדה", "מזדה", "סיאט", "קיה עד 150 אלף", "טויוטה עד 100 אלף", "לקסוס TX350"]) { const r = await ask(page, q), l = r.last.all; console.log(`  «${q}» ${l.length} models: ${l.slice(0, 8).join(", ")}${r.last.msg ? " | " + r.last.msg : ""}`); }
  await ctx.close();
}
// ---- 6. the maker chips and one-maker questions at a person's pace (the first run asked more than one question a second, and the ministry's search
// stopped answering for two minutes): each chip pressed, each word typed, about 7 s apart; the ministry's answers are counted by status
if (PARTS.includes("chips")) {
  for (const [tag, o] of [["1.41.0", {}], ["main's page", { apk: process.cwd() }]]) {
    const { ctx, page, log } = await open(o); const st = {}; console.log(`\n== maker chips at a person's pace, ${tag}`);
    page.on("response", r => { try { if (new URL(r.url()).host === "data.gov.il") st[r.status()] = (st[r.status()] || 0) + 1; } catch {} });
    page.on("requestfailed", r => { try { if (new URL(r.url()).host === "data.gov.il") { const k = (r.failure() || {}).errorText || "failed"; st[k] = (st[k] || 0) + 1; } } catch {} });
    await nap(6000); await page.evaluate(() => { cmp = []; renderCompare(); openCompare("search"); });
    const settle = async () => { const t0 = Date.now(); for (;;) { await nap(500); const s = await page.evaluate(() => ({ msg: document.querySelector("#compareMsg").textContent, n: mGroups.length, l: mGroups.slice(0, 4).map(g => `${g.make} ${g.model}${isFinite(g.to) ? " -" + g.to : ""}`) })); if ((!/מחפשים/.test(s.msg) && Date.now() - t0 > 1500) || Date.now() - t0 > 40000) return s; } };
    const line = (how, q, s) => console.log(`  ${how} «${q}» ${s.n} models: ${s.l.join(", ")}${s.msg ? " | " + s.msg : ""}`), bad = [];
    for (const m of CHIPS) { await page.fill("#mq", ""); await nap(600); await page.click(`#mquick [data-maker="${m}"]`); const s = await settle(); line("chip", m, s); if (!s.n || s.n < 5) bad.push(`${m} ${s.n}`); await nap(6000); }
    say(!bad.length, `${tag}: every maker chip lists at least five models`, bad.join(", "));
    const none = [];
    for (const q of ["מזדה", "ג'יפ", "ג'יפ רנגלר", "ג'יפ רנגלר 2024", "לקסוס", "TESLA", "mazda"]) { await page.fill("#mq", ""); await nap(400); await page.fill("#mq", q); const s = await settle(); line("typed", q, s); if (!s.n) none.push(q); await nap(6000); }
    say(!none.length, `${tag}: every typed maker or model finds something`, none.join(", "));
    console.log("  the ministry's answers by status:", JSON.stringify(st), "script errors:", log.err.length); await ctx.close(); await nap(20000);
  }
}
// ---- 7. what the store page promises, on the car page of the app's test car: PASS and FAIL only, nothing of the car itself
if (PARTS.includes("promises")) {
  const { ctx, page, log } = await open({}); console.log("\n== the store page's promises on the car page (the app's test car)"); await nap(5000);
  await page.fill("#plate", LOCAL ? "7654321" : "38548003"); await page.click("#go");
  const ok = await page.waitForFunction(() => typeof current === "object" && current && !current.offline && !current.notFound && document.body.dataset.screen === "car" && current.cost, null, { timeout: 60000 }).then(() => true, () => false); say(ok, "the car page opens");
  if (ok) {
    await nap(8000);
    const tabs = await page.evaluate(() => [...document.querySelectorAll("[role=tab][data-tab]")].map(x => x.dataset.tab)), T = {};
    for (const k of tabs) { await page.evaluate(k => document.querySelector(`[role=tab][data-tab="${k}"]`).click(), k); await nap(1500); await page.evaluate(() => document.querySelectorAll("#out details:not([open])").forEach(d => { d.open = true; })); await nap(500); T[k] = await page.evaluate(() => document.querySelector("#out").innerText + "\n" + [...document.querySelectorAll("#out input,#out button")].map(e => (e.getAttribute("aria-label") || "") + " " + (e.placeholder || "")).join("\n")); }
    const all = Object.values(T).join("\n"), P = { "owners by type": /פרטי|ליסינג|השכרה|סוחר/, "how long each owner held it": /(שנ(ה|ים|תיים)|חודש(ים|יים)?)/, "test date and validity": /טסט/, "km against the car's age": /לגיל/, "estimated value": /שווי/, "asking price field": /מבוקש|מבקש/, "what was checked, and what cannot be known": /(מה נבדק|בדקנו גם)[\s\S]*שעבוד|שעבוד[\s\S]*(מה נבדק|בדקנו גם)/,
      "four buying stages": /לפני שנפגשים[\s\S]*ליד הרכב[\s\S]*לפני שמשלמים[\s\S]*ביום ההעברה/, "a ready message to the seller": /הודעה/, "insurance history request": /עבר ביטוחי/, "lien check": /שעבוד/, "checklist as PDF": /PDF/, "licence fee": /אגרת/, "usage value": /שווי שימוש/, "how the model holds up": /מחזיק/, "per 1,000 cars": /1,000/, "engine number": /מספר מנוע/, "chassis number": /שלד/,
      "power": /כ״ס/, "consumption": /צריכ/, "safety": /בטיחות/, "equipment list": /אבזור/, "air pollution grade": /זיהום/, "service interval": /טיפול/, "settlement": /הסדר/, "calendar reminder": /יומן/ };
    for (const [k, re] of Object.entries(P)) say(re.test(all), "promise on the car page: " + k);
    say(!/undefined|NaN|\[object/.test(all), "no broken value on any tab"); console.log("  tabs:", tabs.join(", "));
  }
  say(!log.err.length, "promises: no script error"); await ctx.close();
}
await browser.close();
console.log(`\n${res.filter(Boolean).length} passed, ${res.filter(x => !x).length} failed`);
