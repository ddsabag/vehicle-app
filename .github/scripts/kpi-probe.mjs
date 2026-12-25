// Weekly KPI snapshot for the CEO thread (26.10, private file ceo/kpis.json): the /live dashboard's own code (worker/live/worker.js as it is
// on main) runs here on the whole week Sunday to Saturday that ended last Saturday, and the numbers are taken from its data the way the
// screen takes them (same events, same formulas, same targets), so the file and /live never tell two stories. probe-perf branch only, never
// main. Business numbers never reach the log or a branch in clear: the JSON is encrypted with .github/seo-data.pub.pem, the log says only
// which part answered. KPI_END=YYYY-MM-DD picks another week (its Saturday); KPI_TEST_DATA=<file> maps a saved /live data JSON instead of
// running the worker (local test of the mapping; prints in clear, never set in Actions).
//   node kpi-probe.mjs encrypt <in.json> <out.enc.json>   only encrypts a file (the weekly report's JSON in the same run)
import crypto from "node:crypto";
import fs from "node:fs";
function encryptTo(data, file) {
  const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([c.update(data), c.final()]);
  const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
  fs.mkdirSync(file.replace(/[^/]*$/, "") || ".", { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
}
if (process.argv[2] === "encrypt") { encryptTo(fs.readFileSync(process.argv[3]), process.argv[4]); console.log("encrypted"); process.exit(0); }
// GA4 answers about 10 requests at once per property, and the board's own Sunday run or another probe may read at the same time. Here GA4
// calls go 6 at a time (as a Worker's connections do), and a 429 ("Exhausted concurrent requests quota") is asked again after a pause, up to
// 3 times, instead of leaving a number empty (weekend audit 5.12: a run beside another probe lost the savers count). Each try has its own timer.
{ const F = globalThis.fetch, GA = /^https:\/\/analyticsdata\.googleapis\.com\//, q = []; let on = 0;
  const slot = () => on < 6 ? (on++, Promise.resolve()) : new Promise(r => q.push(r)), free = () => { const n = q.shift(); if (n) n(); else on--; };
  globalThis.fetch = async (u, o = {}) => {
    if (!GA.test(String(u && u.url || u))) return F(u, o);
    for (let i = 0; ; i++) {
      await slot(); let r;
      try { r = await F(u, { ...o, signal: AbortSignal.timeout(30e3) }); } finally { free(); }
      if (r.status !== 429 || i >= 3) return r;
      await r.text().catch(() => ""); await new Promise(res => setTimeout(res, 5e3 * (i + 1) + Math.floor(Math.random() * 2e3)));
    }
  };
}
const E = process.env, log = (part, ok, why = "") => console.log(part, ok ? "ok" : "failed " + String(why).replace(/\d/g, "#").slice(0, 160));
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const addD = (d, k) => new Date(Date.parse(d + "T12:00:00Z") + k * 864e5).toISOString().slice(0, 10);
const ilToday = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jerusalem" });
// the last whole Sunday-to-Saturday week: on Sunday it ended yesterday
const lastSat = d => { const w = new Date(d + "T12:00:00Z").getUTCDay(); return addD(d, -((w + 1) % 7 || 7)); };
const END = E.KPI_END || lastSat(ilToday);
// a given end must be a Saturday whose week is over (the Sunday after it in Israel), or the week is not a whole Sunday-to-Saturday week
if (new Date(END + "T12:00:00Z").getUTCDay() !== 6 || END > lastSat(ilToday)) { console.log("KPI_END must be a Saturday of a week that is over"); process.exit(1); }
// GA4 finishes a day some hours after it ends: on the Sunday right after the week, before 09:00 Israel, the Saturday may still be short
const ilHour = +new Date().toLocaleString("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false });
const FRESH = ilToday === addD(END, 1) && ilHour < 9;

// the screen's targets: GOALS and goal() as the page has them (pure lines of the page script, read from the same file)
function screenGoals(src) {
  const pick = re => { const m = re.exec(src); if (!m) throw new Error("not found: " + re.source.slice(0, 40)); return m[0]; };
  const code = [/const CAL_END="[^"]+";/, /const SITE_FROM="[^"]+";/, /const GOALS=\{[\s\S]*?\}\};/, /const addD=\(d,k\)=>[^\n]*;/, /const between=\(a,b\)=>[^\n]*;/,
    /const pois=\(a,lam\)=>\{[^\n]*?return s\};/, /const mEnd=m=>[^\n]*;/, /const MONTHS=GOALS[^\n]*;/, /function goal\(key,day,r\)\{[\s\S]*?return v\.map\(x=>x\*\(r\|\|1\)\)\}/,
    /function band\(a,g,lower,small\)\{[^\n]*\}/, /function calib\(key,actual\)\{[^\n]*\}/].map(pick).join("\n");   // calib(): the base-week calibration (Dudu 26.10)
  return new Function(code + "\nreturn { CAL_END, SITE_FROM, GOALS, goal, band, addD, calib };")();
}

// the first press article (מלכת הכביש, live 12.11 ~07:44 Israel; CEO 12.11): its plain link gives GA4 sessionSource queenoftheroad.co.il, the embedded
// plate box (embed/box/?src=queenoftheroad) gives utm_source queenoftheroad; Cloudflare keeps the referring host. From its first day to END,
// or to today in a run before END reaches it (partial). The site's own src calls such a visit "other", so GA4's session source is used here.
const PRESS = { site: "queenoftheroad", from: "2026-11-12" };
async function pressOf(env, report, cfQuery) {
  const to = END >= PRESS.from ? END : ilToday, dr = [{ startDate: PRESS.from, endDate: to }];
  const has = name => ({ filter: { fieldName: name, stringFilter: { matchType: "CONTAINS", value: PRESS.site, caseSensitive: false } } });
  const rows = await report(env, { dateRanges: dr, dimensions: [{ name: "sessionSource" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: { andGroup: { expressions: [has("sessionSource"), { filter: { fieldName: "eventName", inListFilter: { values: ["session_start", "web_visit", "car_lookup", "car_save", "share"] } } }] } }, limit: 200 });
  const ev = {}, sources = new Set();
  for (const r of rows) { const [src, pf, en] = r.dimensionValues.map(x => x.value), [n] = r.metricValues.map(x => +x.value), k = pf.toLowerCase() + "." + en;
    sources.add(src); ev[k] = ev[k] || [0, 0]; ev[k][0] += n; }
  // users once each: a reader who came by two of the site's addresses (www., m.) is one user, so totalUsers is read without the source split
  const users = await report(env, { dateRanges: dr, dimensions: [{ name: "platform" }, { name: "eventName" }], metrics: [{ name: "totalUsers" }],
    dimensionFilter: { andGroup: { expressions: [has("sessionSource"), { filter: { fieldName: "eventName", inListFilter: { values: ["session_start", "web_visit", "car_lookup", "car_save", "share"] } } }] } }, limit: 50 });
  for (const r of users) { const [pf, en] = r.dimensionValues.map(x => x.value), k = pf.toLowerCase() + "." + en; ev[k] = ev[k] || [0, 0]; ev[k][1] = +r.metricValues[0].value; }
  const inst = await report(env, { dateRanges: dr, dimensions: [{ name: "firstUserSource" }], metrics: [{ name: "newUsers" }],
    dimensionFilter: { andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "Android" } } }, has("firstUserSource")] } } });
  // the article's fixed links (go/press?c=queenoftheroad, 15.11): the site's own campaign field, landings and the checks of those visits
  const camp = await report(env, { dateRanges: dr, dimensions: [{ name: "eventName" }], metrics: [{ name: "eventCount" }, { name: "totalUsers" }],
    dimensionFilter: { andGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "web" } } }, has("customEvent:camp"),
      { filter: { fieldName: "eventName", inListFilter: { values: ["link_landing", "car_lookup"] } } }] } } });
  for (const r of camp) { const k = "camp." + r.dimensionValues[0].value; ev[k] = [+r.metricValues[0].value, +r.metricValues[1].value]; }
  let cf = null;
  try { const g = await cfQuery(env, PRESS.from, "refererHost", 200, to);
    cf = g ? g.filter(x => String(x.dimensions && x.dimensions.refererHost || "").toLowerCase().includes(PRESS.site)).reduce((a, x) => a + (x.sum && x.sum.visits || 0), 0) : null; }
  catch (e) { cf = { error: String(e.message || e).slice(0, 120) }; }
  return { from: PRESS.from, to, partial: to === ilToday, sources: [...sources], ev, installs: inst.reduce((a, r) => a + +r.metricValues[0].value, 0), cf_visits: cf };
}

// Google Play's own acquisition split (CEO full review 12.11, Sunday step 2d): every store-performance export in the Play reports bucket
// other than the by-country one (by traffic source, with the search term and UTM columns when Play writes them), for the months of Play's
// window (the window /live's Play numbers use: stats.W, and stats.P before it). Rows are summed per window by their text columns; the
// files found are listed, so a missing kind shows. Same service account and CSV reader as /live (googleToken, csvText, csvRows, isoDay).
const PKG = "com.ddsabag.pratirechev";
export function sumSources(rows, W, P, isoDay) {
  if (!rows.length) return { cols: [], text: [], rows: [] };
  const cols = Object.keys(rows[0]), skip = c => c === "date" || /package/.test(c) || /rate/.test(c);
  const isNum = v => String(v ?? "").trim() !== "" && isFinite(Number(String(v).replace(/,/g, "")));
  const numeric = cols.filter(c => !skip(c) && !/source|term|utm|channel|country|campaign|medium/.test(c) && rows.every(r => r[c] == null || String(r[c]).trim() === "" || isNum(r[c])));
  const text = cols.filter(c => !skip(c) && !numeric.includes(c)), M = new Map();
  for (const r of rows) {
    const day = isoDay(r.date || ""), w = day >= W[0] && day <= W[1] ? "w" : day >= P[0] && day <= P[1] ? "p" : null; if (!w) continue;
    const key = text.map(c => r[c] || "").join("\u0001");
    const o = M.get(key) || { ...Object.fromEntries(text.map(c => [c, r[c] || ""])), w: Object.fromEntries(numeric.map(c => [c, 0])), p: Object.fromEntries(numeric.map(c => [c, 0])) };
    for (const c of numeric) o[w][c] += Number(String(r[c] || "0").replace(/,/g, "")) || 0;
    M.set(key, o);
  }
  const first = numeric[0];
  return { cols: numeric, text, rows: [...M.values()].sort((a, b) => (first ? b.w[first] - a.w[first] || b.p[first] - a.p[first] : 0)).slice(0, 60), more: Math.max(0, M.size - 60) };
}
async function playSources(env, W2) {
  const { googleToken, csvText, csvRows, isoDay, st } = W2;
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0];
  if (!bucket) return { error: "no bucket" };
  const W = st && st.W || [addD(END, -6), END], P = st && st.P || [addD(W[0], -7), addD(W[0], -1)];
  const H = { authorization: "Bearer " + await googleToken(env) }, B = "https://storage.googleapis.com/storage/v1/b/" + encodeURIComponent(bucket) + "/o";
  const get = async u => { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30e3) }); if (!r.ok) throw new Error(r.status + " " + (await r.text()).replace(/\s+/g, " ").slice(0, 140)); return r; };
  const names = []; let pt = "";
  do { const j = await (await get(B + "?prefix=" + encodeURIComponent("stats/store_performance/") + "&fields=items(name),nextPageToken" + (pt ? "&pageToken=" + encodeURIComponent(pt) : ""))).json();
    for (const it of j.items || []) names.push(it.name); pt = j.nextPageToken || ""; } while (pt);
  const months = [...new Set([P[0], W[1]].map(d => d.slice(0, 7).replace("-", "")))];
  const want = names.filter(n => n.includes(PKG) && months.some(m => n.includes("_" + m + "_")) && !/_country\.csv$/.test(n));
  const kinds = {};
  for (const n of want) {
    const kind = n.replace(/^.*_\d{6}_/, "").replace(/\.csv$/, ""), rows = csvRows(csvText(await (await get(B + "/" + encodeURIComponent(n) + "?alt=media")).arrayBuffer()));
    (kinds[kind] ||= []).push(...rows);
  }
  const out = { window: W, prev_window: P, files: names.filter(n => n.includes(PKG)).map(n => n.replace(/^.*\//, "").replace(PKG + "_", "")), kinds: {} };
  for (const [k, rows] of Object.entries(kinds)) out.kinds[k] = sumSources(rows, W, P, isoDay);
  return out;
}

// Does a saved car bring people back? New devices in Israel that checked a car, by what they did on the day they installed: saved a car (first_save is
// sent on that day only) or did not. Both start at their first check; "back" is a new session within 7, 30 or 60 days. Whole install weeks (Monday to
// Sunday) from 21.10.2026 to the last one whose window is over by the day end; each group is two plain ranges in one request: everyone who began from
// the first day to the end of the last week's window, less those who began after that week.
// Until 25.12.2026 the second group was "never saved at all". Whoever saves later has come back to do it, so leaving those people out made the others
// look as if they return less than they do. The groups are now set on the install day, before anyone came back, as in return_7d.
async function exactWindows(env, funnel, end) {
  const FROM = "2026-10-21", mon = d => addD(d, -((new Date(d + "T12:00:00Z").getUTCDay() + 6) % 7)), f = (k, v) => ({ funnelFieldFilter: { fieldName: k, stringFilter: { value: v } } }), out = { end, from: FROM };
  const steps = n => [{ name: "start", filterExpression: { andGroup: { expressions: [{ funnelEventFilter: { eventName: "car_lookup" } }, f("platform", "Android"), f("countryId", "IL")] } } },
    { name: "back", isDirectlyFollowedBy: false, withinDurationFromPriorStep: n * 86400 + "s", filterExpression: { funnelEventFilter: { eventName: "session_start" } } }];
  const C = (...ns) => ({ andConditionGroups: ns.map(n => ({ conditionScoping: "USER_CRITERIA_ACROSS_ALL_SESSIONS", segmentFilterExpression: { segmentEventFilter: { eventName: n } } })) });
  const SAVED = { name: "saved_that_day", userSegment: { userInclusionCriteria: C("first_open", "first_save") } };
  const NOT = { name: "did_not", userSegment: { userInclusionCriteria: C("first_open"), exclusion: { userExclusionDuration: "USER_EXCLUSION_PERMANENT", userExclusionCriteria: C("first_save") } } };
  for (const n of [7, 30, 60]) {
    const sun = addD(mon(addD(end, 1 - n)), -1); if (sun < FROM) { out[n] = { s: { n: 0, back: 0 }, ns: { n: 0, back: 0 } }; continue; }
    const ask = async group => { const rows = await funnel(env, { dateRanges: [{ startDate: FROM, endDate: addD(sun, n) }, { startDate: addD(sun, 1), endDate: addD(sun, n) }], funnel: { isOpenFunnel: false, steps: steps(n) }, segments: [group] });
      const at = (k, i) => { const r = rows.find(x => { const v = x.dimensionValues.map(y => y.value); return v[0].startsWith(i + ".") && v[v.length - 1] === "date_range_" + k; }); return r ? +r.metricValues[0].value : 0; };
      return { n: Math.max(0, at(0, 1) - at(1, 1)), back: Math.max(0, at(0, 2) - at(1, 2)) }; };
    out[n] = { s: await ask(SAVED), ns: await ask(NOT) };
  }
  return out;
}

async function runWorker() {
  // the worker as a module: its default export kept aside, collect() exported; the week's last day set to END instead of "yesterday after noon"
  // (until live-78 a line of collectWeekly; since live-79, 25.12.2026, a function of its own, which the week and the clock's jobs read)
  const DAY = "addDays(today, ilHour(Date.now()) >= 12 ? -1 : -2);", LINE = [["const end = " + DAY, "const end = " + JSON.stringify(END) + ";"],
    ["const reportEnd = today => " + DAY, "const reportEnd = () => " + JSON.stringify(END) + ";"]].filter(([o]) => WJS.split(o).length === 2);
  if (LINE.length !== 1) throw new Error("the week line of collectWeekly changed: update kpi-probe.mjs");
  // helpers for the Play sources read, exported only when the worker still has them (a missing name would break the whole import)
  const PLAY = ["googleToken", "csvText", "csvRows", "isoDay"], extra = [...PLAY, "goalsGet", "goalsRead", "funnel", "JOBS_KEY"].filter(n => new RegExp("(?:const|let|function)\\s+" + n + "\\b").test(WJS));
  const src = WJS.replace("export default", "const _d =").replace(LINE[0][0], () => LINE[0][1]) + "\nexport { collect, gView, GOALS_ERR, testsOf, report, cfQuery" + extra.map(n => ", " + n).join("") + " };";
  const tmp = E.W_TMP || "/tmp/kpi-worker.mjs";
  fs.writeFileSync(tmp, src);
  const toml = fs.existsSync(E.W_TOML || "") ? fs.readFileSync(E.W_TOML, "utf8") : "";
  const tv = (k, dflt) => (new RegExp("^" + k + '\\s*=\\s*"([^"]+)"', "m").exec(toml) || [0, dflt])[1];
  // Workers KV read through Cloudflare's API (the tallies and closed months /live keeps); nothing is written from here
  // the secret may hold Cloudflare's whole test command (curl ... -H "Authorization: Bearer <token>"): the token is taken from it, as
  // workers-deploy.mjs cleanToken does, or fetch cannot send the header and its error would carry the secret
  const rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
  const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
  const cf = p => fetch("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
  let ns = null;
  const nsId = async () => ns ??= ((await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || []).find(x => x.title === "luchit-alerts")?.id || "";
  const ALERTS = {
    get: async (k, type) => { const id = await nsId(); if (!id) return null; const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); if (r.status === 404) return null; if (!r.ok) throw new Error("kv " + r.status); return type === "json" ? r.json() : r.text(); },
    put: async () => {}, list: async () => ({ keys: [] }),
  };
  globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
  const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", "557990379"), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", "pubsite_prod_4688106336294834537"),
    GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
  const M = await import(tmp), { collect, gView, GOALS_ERR, testsOf, report, cfQuery } = M, goalsGet = M.goalsGet || M.goalsRead;
  const d = await collect(env);
  // since live-79 the return windows are asked by the Worker's own clock and kept for the board's last day, which on a Sunday morning is the
  // Friday: here they are asked for this week's Saturday, as the rest of the file. An answer kept for that very day is used as it is
  // does a saved car bring people back: the file always counts it by itself (25.12.2026). Up to live-78 the dashboard put a return in the week it
  // happened in, so returns went missing, and up to live-80 it compared with those who never saved; both are explained above exactWindows
  if (M.funnel && d.weekly) try { d.weekly.retWin = await exactWindows(env, M.funnel, END); if (d.errors) delete d.errors["ga4 return windows"]; }
    catch (e) { (d.errors ||= {})["ga4 return windows"] = String(e.message || e).slice(0, 160); d.weekly.retWin = null; }
  // Google Play's acquisition split by traffic source and search term (CEO 12.11), beside /live's own Play numbers
  try { d.playSrc = PLAY.every(n => extra.includes(n)) ? await playSources(env, { googleToken: M.googleToken, csvText: M.csvText, csvRows: M.csvRows, isoDay: M.isoDay, st: d.stats && d.stats.ok ? d.stats : null })
    : { error: "worker helpers missing: " + PLAY.filter(n => !extra.includes(n)).join(", ") }; }
  catch (e) { d.playSrc = { error: String(e.message || e).slice(0, 160) }; }
  // known test sends (KNOWN_TESTS in worker.js, the same list /live subtracts): left out of the week counts below as well
  d.tests = testsOf ? { leads: testsOf("b2b_lead_submit", addD(END, -6), END), leads_prev: testsOf("b2b_lead_submit", addD(END, -13), addD(END, -7)), newsletter: testsOf("newsletter_confirm", addD(END, -6), END) } : null;
  // press links (CEO 12.11): visits from the first press article, read with the same GA4 and Cloudflare calls /live uses
  try { d.press = report && cfQuery ? await pressOf(env, report, cfQuery) : null; } catch (e) { d.press = { error: String(e.message || e).slice(0, 160) }; }
  // the live goals as /live keeps them (KV lv:goals, from 8.11), the same view the page gets; read only
  try { const st = goalsGet ? await goalsGet(env) : null, er = GOALS_ERR ? await ALERTS.get(GOALS_ERR, "json").catch(() => null) : null;
    d.goalsLive = st ? { ...gView(st, ilToday), at: st.at || null, err: er ? er.why : null } : { none: true, err: er ? er.why : null }; }
  catch (e) { d.goalsLive = { error: String(e.message || e).slice(0, 160) }; }
  return d;
}

// what each field means, in the file itself (the reader is the CEO thread, not this code)
const FIELDS = {
  goals: "היעדים החיים כפי שהלוח שומר אותם (מ-8.11): last יום ראשון האחרון שנשפט, items לכל מדד (name, owner, s הסטטוס של השבוע שנשפט wk, v מול tgt, now היעד לשבוע הנוכחי cw, watch במעקב בלי יעד, road הדרך לשער של 31.3, red כש-3 מתוך 4 השבועות באדום), props הצעות להוריד יעד שמחכות לדודו, log היומן, fc: לא תחזית. pace הוא קצב השינוי השבועי של 4 השבועות השלמים האחרונים, ו-x הוא לאן הקצב הזה מגיע בשבוע שההחלטה קוראת (weeks שבועות קדימה, from השבוע האחרון) אם יימשך בדיוק כך; שבוע חריג אחד מזיז אותו מאוד, ולכן לא לקרוא אותו כצפי ל-31.3. מ-live-79 השבוע הזה הוא 21.3 עד 27.3 (gw; קודם נספר השבוע שאחריו), ו-lo ו-hi הם הטווח של הקצב, xl ו-xh הטווח של x. installs שם במעקב בלי יעד. none: עוד לא רץ. err: למה הריצה האחרונה לא הצליחה.",
  week: "השבוע המדווח, ראשון עד שבת; prev_week: השבוע שלפניו. בכל מדד: week מול prev.",
  status: "ok עומד ביעד, warn קרוב ליעד, bad רחוק מהיעד, ref במעקב בלי יעד (נבחן מול הטווח הרגיל שלו), cal שבוע כיול (אין שיפוט), early מעט מדי נתונים לשפוט, nodata אין נתון, pending הלוח עוד לא שפט את השבוע (ראו notes). כמו בלוח /live.",
  weekly_checks: "בדיקות רכב בשבוע (car_lookup): האפליקציה בישראל והאתר; app ו-web הם הפיצול. היעד השבועי היחיד של הלוח (1.12): target היעד של השבוע לפי הקו שבתוקף כשנשפט, pct_of_target והסטטוס מהלוח. road הדרך לשער של 31.3: go קו ההמשך, turn קו שינוי הכיוון, need הצמיחה השבועית שנדרשת מחציון 4 השבועות האחרונים, weeks השבועות שנשארו, line הצמיחה השבועית של הקו שבתוקף, end לאן הקו מגיע בשבוע שההחלטה קוראת (מ-live-79: 21.3 עד 27.3. קו שצויר לפני כן כיוון לשבוע שאחריו, ולכן הוא נגמר שם מעט מתחת ל-go, עד הציור מחדש ביום ראשון הראשון של החודש), now היעד לשבוע הנוכחי (cw) על הקו, anchor ו-anchor_week העוגן של הקו (anchor_weeks השבועות שלו), med החציון שעליו עוגן הקו כשנקבע (לא זה ש-need מחושב ממנו), need_from חציון 4 השבועות האחרונים שהלוח שפט (ממנו need מחושב), judged_week השבוע האחרון שהלוח שפט, pending אמת כשהלוח עוד לא שפט את השבוע של הקובץ (אז road מהשיפוט הקודם), red מאז מתי 3 מתוך 4 השבועות מתחת לקו. plan, target_calib, base_week ו-calib_ratio: התוכנית והיעד המכויל הישן, להשוואה בלבד ולא לשיפוט.",
  installs: "התקנות חדשות בישראל לפי גוגל אנליטיקס (משתמשי אנדרואיד חדשים, פתיחה ראשונה). במעקב בלי יעד מאז 1.12 (watch, החלטת דודו): אין target, אין pct_of_target ואין plan, והסטטוס ref. board: מה שהלוח שומר, wk השבוע, v הערך, lo ו-hi טווח 90% של הערך, hist עד 8 השבועות האחרונים (השבוע והערך). play: המספרים של Google Play עצמו, באיחור של כמה ימים ובחלון שלו (window).",
  return_7d: "מתוך ההתקנות של שבוע, כמה חזרו לאפליקציה תוך 7 ימים (app_return). week הוא שבוע ההתקנות שלפני השבוע המדווח, כדי שיעברו 7 ימים. savers: מי ששמר רכב ביום ההתקנה; non_savers: מי שלא. pooled_4w: ארבעה שבועות התקנות מאוחדים שעבר עליהם שבוע, ratio_x = אחוז החוזרים מהשומרים חלקי אחוז החוזרים מהלא שומרים; כלל הפתיחה מחדש של תיק הרכב: פי 1.5 ומעלה.",
  new_savers: "התקנות חדשות ששמרו רכב ביום ההתקנה (first_save), לפי יום ההתקנה. devices_saved_a_car: מכשירים באפליקציה ששמרו רכב כלשהו בשבוע (שמירה באתר לא נספרת כאן; save_doors מפריד אפליקציה ואתר).",
  share: "שיתופים (share: דוח רכב או השוואה) ופתיחות חלון השיתוף (share_open). שבר בהגדרה: מגרסה 1.39 (22.11) האפליקציה סופרת share כשתפריט השיתוף של הטלפון נפתח, כי היא לא יודעת אם נבחרה אפליקציה; עד 1.38.5 נספרה רק בחירה בחלון השיתוף של הדף (בערך חצי מהפתיחות). לכן share ל-100 בדיקות מ-22.11 לא בר השוואה למה שלפניו, ועלייה מאז היא בעיקר ההגדרה; לכוונת שיתוף לקרוא את share_open ל-100 בדיקות. per_100_checks: שיתופים ל-100 בדיקות. במעקב בלי יעד מאז 1.12 (watch): אין target_per_100, והסטטוס ref; board כמו בהתקנות. arrived_from_share: כניסות מקישור ששותף; installs_from_share: התקנות מקישור ששותף.",
  play_rating: "הדירוג הממוצע ב-Google Play (לכל הזמנים, נכון ל-as_of), מספר הדירוגים (count) ומספר הביקורות עם טקסט (with_text).",
  organic_q1: "שאלה 1 של החודש: אחוז הבדיקות באתר שהגיעו ממקורות שאינם קישורי קמפיין, מתוך בדיקות באתר שהמקור שלהן ידוע. אורגני כמו בלוח /live: google, search, direct, site, share, ai (עוזרי AI, מ-12.11) ו-other. האפליקציה לא נכללת. בקבצים של 15.11 עד 29.11 ai נשאר בחוץ (ראו notes.organic_q1_ai).",
  b2b_leads: "פניות עסקיות מהטופס בדף העסקים (b2b_lead_submit) בשבוע ומאז 1.10; newsletter: אישורי הרשמה למגזין. הספירות מאז 1.10 (since_2026_10_01 וה-newsletter שלצידה) רצות עד רגע ההרצה, לא עד סוף השבוע של הקובץ.",
  failure_pct: "אחוז הבדיקות שנכשלו מצד המערכת (משרד התחבורה לא ענה, החיבור נפל באמצע הבדיקה, תקלה אצלנו) מתוך כל הניסיונות. טלפון שלא היה מחובר לרשת בכלל לא נספר (30.11): באתר מ-30.11, באפליקציה מגרסה 1.40.0. failed: הכשלים שנספרים; attempts: כל הניסיונות, כולל מספר שלא נמצא במאגר וכשל בלי רשת שאינם נספרים, ולכן failed ועוד weekly_checks אינו שווה ל-attempts. target_max: הקו של הלוח (עד אותו ירוק); red_above: מעליו אדום, רק כשכל טווח ה-90% (range_90) מעליו; הסטטוס מהלוח.",
  slow_pct: "אחוז הבדיקות שלקחו יותר מ-5 שניות, מתוך בדיקות שהזמן שלהן ידוע. מעל 10% דורש תשומת לב.",
  press_queenoftheroad: "הפניות מהכתבה במלכת הכביש (queenoftheroad.co.il) מיום פרסומה (from) עד to: site_visits_cloudflare ביקורים באתר שהמפנה שלהם הוא האתר שלה (Cloudflare); web_visitors_ga4, web_visits_ga4, site_checks, site_checkers ו-site_saves ריקים מ-6.12 (אירועי האתר מגיעים לגוגל אנליטיקס בלי מקור ביקור, ולכן הם תמיד הראו אפס); app_installs_tagged התקנות שהמקור שלהן נשאר queenoftheroad; sources שמות המקור שנמצאו; camp_landings כניסות לאתר מהקישורים המתוקנים של הכתבה (go/press עם c=queenoftheroad) ו-camp_checks בדיקות רכב מהביקורים האלה, לפי שדה הקמפיין של האתר (כמו בנתוני הקמפיינים). partial: הריצה לפני שהשבוע הגיע ליום הפרסום, המספרים עד היום.",
  play_sources: "מקורות ההתקנות לפי Google Play עצמו (דוחות ביצועי דף החנות בדלי הדוחות, חוץ מהקובץ לפי מדינה): window החלון של Play (כמו installs.play) ו-prev_window שלפניו; files כל קובצי ביצועי החנות שנמצאו; kinds לכל סוג קובץ (למשל traffic_source): text העמודות שמתארות את המקור (מקור תנועה, מונח חיפוש, utm), cols העמודות המספריות (מבקרים ורכישות בדף החנות), rows שורה לכל צירוף מקור עם w סכום החלון ו-p סכום החלון הקודם, הגדולות קודם (עד 60; more כמה נשארו בחוץ).",
  notes: "הסבר לכל מדד ריק או חלקי. errors: מקור שלא ענה בהרצה.",
};

// the numbers, as the screen reads them (render() in the page script: tiles 1-4, health, slow, the month's questions, milestones)
function kpis(d, S) {
  const W = d.weekly || null, ev = W && W.ev, E0 = ev ? ev[0] : null, E1 = ev ? ev[1] : null, ge = (o, k, i) => o && o[k] ? o[k][i || 0] : 0;
  const end = W ? W.end : null, prevEnd = end ? S.addD(end, -7) : null, cal = !end || end < S.CAL_END, days = W && W.days, notes = {};
  if (FRESH) notes.maturity = "הקריאה רצה ביום ראשון לפני 09:00: גוגל אנליטיקס אולי עוד לא סיים את יום שבת, והשבוע עלול להיות חסר.";
  const week = e => { if (!days) return null; let s = 0; for (let i = 0; i < 7; i++) s += days[S.addD(e, -i)] || 0; return s; };
  const wsum = (k, e) => { const o = W && W.series && W.series[k]; if (!o) return null; let s = 0; for (let i = 0; i < 7; i++) s += o[S.addD(e, -i)] || 0; return s; };
  const dm = x => +x.slice(8, 10) + "." + +x.slice(5, 7), r1 = x => x == null || !isFinite(x) ? null : Math.round(x * 10) / 10, rg = g => g ? { base: r1(g[1]), range: [r1(g[0]), r1(g[2])] } : null;
  // the calibration as the page does it (calib()): once the base week is over, its checks from the day by day counts and its installs from the
  // first opens series; base_week shows what the ratio came from
  const CB = S.GOALS.calib, base = !!end && end >= CB.end, cw = days && base ? week(CB.end) : null, ci = base ? wsum("first_open", CB.end) : null;
  const RC = cw != null ? S.calib("weekly_checks", cw) : 1, RI = base ? S.calib("installs_week", ci) : 1, calI = CB.keys.includes("installs_week");
  const model = k => S.goal(k, CB.end)[1], bw = (k, v) => base && v != null ? { from: S.addD(CB.end, -6), to: CB.end, actual: v, plan: r1(model(k)) } : null;
  const out = {};
  if (!ev) notes.ga4 = "גוגל אנליטיקס לא ענה על השבוע: " + Object.keys(W && W.errors || d.errors || {}).join(", ");

  // 1. weekly car checks (north star): app + site, the week's target after the base week
  { const L = ev ? ge(E0, "car_lookup") : null, Lp = ev ? ge(E1, "car_lookup") : null, site = wsum("site_lookup", end), sitep = wsum("site_lookup", prevEnd);
    const G = end && !cal ? S.goal("weekly_checks", end, RC) : null;
    let s = !ev ? "nodata" : cal ? "cal" : S.band(L, G, false, true); if (s === "ok" && Lp >= 30 && L < .8 * Lp) s = "warn";
    const P = end ? S.goal("weekly_checks", end, 1) : null, pace = L != null ? L / model("weekly_checks") : null;
    out.weekly_checks = { week: L, prev: Lp, plan: rg(P), app: site != null && L != null ? Math.max(0, week(end) - site) : null, web: site, app_prev: sitep != null && Lp != null ? Math.max(0, week(prevEnd) - sitep) : null, web_prev: sitep,
      target: rg(G), pct_of_target: G && L != null ? Math.round(L / G[1] * 100) : null, base_week: bw("weekly_checks", cw), calib_ratio: cw != null && RC != null ? Math.round(RC * 100) / 100 : null, status: s };
    if (!G) notes.weekly_checks_target = "שבוע הבסיס הוא " + dm(S.addD(CB.end, -6)) + "–" + dm(CB.end) + ": לפיו נקבע היעד (התוכנית צפתה " + Math.round(model("weekly_checks")) + "), ומהשבוע שאחריו יש יעד לכל שבוע. plan הוא יעד התוכנית לפני הכיול.";
    if (pace != null && end < CB.end && pace > CB.hi) notes.weekly_checks_calibration = "השבוע היה פי " + r1(pace) + " מצפי התוכנית לשבוע הבסיס (" + Math.round(model("weekly_checks")) + "), והכיול מוגבל עד פי " + CB.hi + ": אם שבוע הבסיס ייצא כך, היעד מ-" + dm(S.addD(CB.end, 1)) + " יהיה נמוך מהקצב בפועל.";
    if (cw != null && RC >= CB.hi) notes.weekly_checks_calibration = "שבוע הבסיס היה פי " + r1(cw / model("weekly_checks")) + " מצפי התוכנית, והכיול נעצר בתקרה (פי " + CB.hi + "): היעדים נמוכים מהקצב בפועל.";
    if (prevEnd && S.addD(prevEnd, -6) < S.SITE_FROM) notes.weekly_checks_web = "באתר הבדיקות נספרות מ-15.10, לכן שבוע שמתחיל לפני כן חלקי באתר."; }

  // 2. new installs: first opens in Israel (GA4 new Android users in IL), the target once the app is live and the base week is over; Google
  // Play's own count (a few days late, its own window) beside it
  { const A = W && W.app, a = A ? A[0].newUsers : null, ap = A ? A[1].newUsers : null, live = d.play === "live", tg = live && !cal && end && RI != null ? S.goal("installs_week", end, RI) : null;
    const PS = d.stats && d.stats.ok && d.stats.cur ? d.stats : null, P = end ? S.goal("installs_week", end, 1) : null;
    // Google's file by country leaves days out (late, or too few people): a week that is not whole is no number, as on the board (vdays, live-79; before it, a week of zeros)
    const vd = PS && PS.cur.vdays, whole = !!(PS && PS.store && (vd === undefined ? PS.cur.visitors > 0 : vd === 7));
    out.installs = { week: a, prev: ap, plan: rg(P), target: rg(tg), pct_of_target: tg && a != null ? Math.round(a / tg[1] * 100) : null,
      base_week: calI ? bw("installs_week", ci) : null, calib_ratio: calI && ci != null && RI != null ? Math.round(RI * 100) / 100 : null,
      status: a == null ? "nodata" : !live ? "early" : cal ? "cal" : S.band(a, tg, false, true),
      play: PS ? { window: PS.W, users: PS.cur.users, prev_window: PS.P, prev: PS.prev.users, uninstalls: PS.cur.uninstalls,
      store_visitors: whole ? PS.cur.visitors : null, store_acquisitions: whole ? PS.cur.acquisitions : null, installed_now: PS.active, installed_day: PS.activeDay } : null };
    if (!PS) notes.installs_play = "דוחות Google Play לא נקראו: " + String(d.stats && d.stats.why || d.stats && d.stats.error || "אין נתון").slice(0, 120);
    else { notes.installs_play = "Google Play מוסר באיחור של כמה ימים ובחלון שלו (window), ולכן הוא לא אותו שבוע כמו week.";
      if (out.installs.play.store_visitors == null) notes.installs_store = "ביקורים בדף החנות בישראל: " + (vd ? "הקובץ של Google Play לפי מדינה מכסה רק " + vd + " מתוך 7 ימי החלון, ולכן אין כאן מספר" : "בקובץ של Google Play לפי מדינה אין שורות לישראל בחלון") + " (כמו בלוח). play_sources קורא קובץ אחר, לפי מקור, לכל המדינות יחד, ולכן שם יש מספרים: הם לא ישראל בלבד."; }
    if (!tg) notes.installs_target = !live ? "האפליקציה עוד לא בחנות: אין יעד." : cal ? "יעד ההתקנות נשפט מהשבוע שאחרי שבוע הבסיס " + dm(S.addD(CB.end, -6)) + "–" + dm(CB.end) + (calI ? ", ולפיו הוא נקבע (התוכנית צפתה " + Math.round(model("installs_week")) + "); plan הוא יעד התוכנית לפני הכיול." : "; plan הוא יעד התוכנית (לא מכויל לפי הבדיקות).")
      : "אין יעד: ההתקנות של שבוע הבסיס לא נקראו מגוגל אנליטיקס.";
    else if (calI && RI >= CB.hi) notes.installs_calibration = "שבוע הבסיס היה פי " + r1(ci / model("installs_week")) + " מצפי התוכנית בהתקנות, והכיול נעצר בתקרה (פי " + CB.hi + ")."; }

  // 3. 7-day return of new installs (from 1.36, 21.10): the install week whose 7 days are over, and the week before it; saver vs non-saver as Q2
  { const C = W && W.coh, QF = "2026-10-21";
    const cohort = (a, b) => { if (!C) return null; let I = 0, Sv = 0, R1 = 0, R0 = 0, Est = 0, n = 0;
      for (const [day, o] of Object.entries(C)) if (day >= a && day <= b && day >= QF) { n++; I += o[0]; Sv += o[1]; R1 += o[2]; R0 += o[3]; Est += o[4] || 0; }
      if (!n) return null; const N0 = Math.max(0, I - Sv);
      return { installs_from: a < QF ? QF : a, installs_to: b, installs: I, returned: R1 + R0, rate_pct: I ? r1((R1 + R0) / I * 100) : null,
        savers: Sv, savers_returned: R1, savers_rate_pct: Sv ? r1(R1 / Sv * 100) : null, non_savers: N0, non_savers_returned: R0, non_savers_rate_pct: N0 ? r1(R0 / N0 * 100) : null, estimated: Est }; };
    const c0 = end ? cohort(S.addD(end, -13), S.addD(end, -7)) : null, c1 = end ? cohort(S.addD(end, -20), S.addD(end, -14)) : null;
    // the car file reopen rule (Dudu 8.11 via the CEO thread): savers return in 7 days at x1.5 or more of non-savers, over the last 4 install weeks pooled
    const p4 = end ? cohort(S.addD(end, -34), S.addD(end, -7)) : null, rs = p4 && p4.savers ? p4.savers_returned / p4.savers : null, rn = p4 && p4.non_savers ? p4.non_savers_returned / p4.non_savers : null;
    // from the counts, not the rounded percentages; no non-saver returned: no ratio, and the line is met when any saver returned
    const x = rs != null && rn ? Math.round(rs / rn * 100) / 100 : null, meets = rs == null || rn == null ? null : rn ? x >= 1.5 : rs > 0;
    out.return_7d = { week: c0, prev: c1, pooled_4w: p4 ? { ...p4, ratio_x: x, reopen_line_x: 1.5, meets_line: meets } : null };
    if (p4 && rn === 0) notes.return_7d_ratio = "אף אחד ממי שלא שמר רכב לא חזר בארבעת השבועות, ולכן אין יחס: הקו נחשב כעומד אם חזר לפחות אחד מהשומרים.";
    if (p4 && p4.installs_from > S.addD(end, -34)) notes.return_7d_pooled = "ארבעת השבועות המאוחדים מתחילים ב-21.10 (1.36), ולכן הם קצרים מ-4 שבועות עד 18.11.";
    if (!C) notes.return_7d = "גוגל אנליטיקס לא ענה על חזרות.";
    else { if (!c0) notes.return_7d = "עוד אין שבוע התקנות שעברו עליו 7 ימים: החזרה נמדדת מהתקנות של 21.10 ואילך (1.36), וכל יום התקנות נספר שבוע אחריו.";
      if (!c1) notes.return_7d_prev = "נמדד מ-21.10 (גרסה 1.36): לשבוע ההתקנות הזה אין נתון."; if (c0 && c0.installs_from > S.addD(end, -13)) notes.return_7d = "שבוע ההתקנות חלקי: נמדד מ-21.10.";
      if ((c0 && c0.estimated) || (c1 && c1.estimated)) notes.return_7d_estimated = "חלק מהשמירות והחזרות שויכו ליום ההתקנה לפי התאריך שלהן (האפליקציה לא שלחה את יום ההתקנה לפני 1.38): הערכה."; } }

  // 4. new savers: new installs that saved a car on the install day (first_save), by install day in the week; devices that saved any car
  { const C = W && W.coh, sum = (a, b) => { if (!C) return null; let s = 0, n = 0; for (const [day, o] of Object.entries(C)) if (day >= a && day <= b) { s += o[1]; n++; } return n ? s : null; };
    out.new_savers = { week: end ? sum(S.addD(end, -6), end) : null, prev: end ? sum(S.addD(end, -13), prevEnd) : null,
      devices_saved_a_car: W && W.savers ? W.savers.car_save ?? 0 : null, devices_saved_a_car_prev: W && W.saversP ? W.saversP.car_save ?? 0 : null, first_save_events: ev ? ge(E0, "first_save") : null, first_save_events_prev: ev ? ge(E1, "first_save") : null };
    if (end && S.addD(end, -6) < "2026-10-21") notes.new_savers = "שמירה ביום ההתקנה נמדדת מ-21.10 (1.36): שבוע שמתחיל לפני כן חלקי, ושבוע שכולו לפני כן ריק.";
    else if (end && S.addD(end, -13) < "2026-10-21") notes.new_savers_prev = "שמירה ביום ההתקנה נמדדת מ-21.10 (1.36): השבוע הקודם חלקי."; }

  // 5. shares: shares and share-sheet opens, per 100 checks, arrivals and installs that came from a shared link
  { const L = ge(E0, "car_lookup"), Lp = ge(E1, "car_lookup"), Lm = ge(ev && ev[2], "car_lookup"), sh = W && W.shared, GS = end ? S.goal("share_per_100", end) : null, rate = ev && L ? ge(E0, "share") / L * 100 : null;
    const rate28 = ev && Lm ? ge(ev[2], "share") / Lm * 100 : null, judged = L >= 100 ? rate : Lm >= 100 ? rate28 : null;
    out.share = { week: ev ? ge(E0, "share") : null, prev: ev ? ge(E1, "share") : null, share_open: ev ? ge(E0, "share_open") : null, share_open_prev: ev ? ge(E1, "share_open") : null,
      per_100_checks: r1(rate), per_100_checks_prev: ev && Lp ? r1(ge(E1, "share") / Lp * 100) : null, per_100_checks_28d: r1(rate28), target_per_100: rg(GS),
      status: !ev ? "nodata" : judged == null ? "early" : cal ? "cal" : S.band(judged, GS, false, false),
      arrived_from_share: sh ? sh[0].web + sh[0].app : null, arrived_from_share_prev: sh ? sh[1].web + sh[1].app : null, installs_from_share: sh ? sh[0].inst ?? null : null };
    if (ev && L < 100) notes.share = "פחות מ-100 בדיקות בשבוע: הלוח שופט את הקצב על 28 ימים עד שיש 100."; }

  // 6. store rating: the lifetime average of the newest day in Play's ratings report, and every rating counted in its reviews reports
  { const RA = d.rating && d.rating.ok ? d.rating : null;
    out.play_rating = RA ? { avg: RA.avg, count: RA.n, with_text: RA.txt, as_of: RA.avgDay || RA.last, own_average: !!RA.own, milestone_m3: "4.5 ומעלה עם 60 דירוגים לפחות (השער של 31.3)" } : null;
    if (!RA) notes.play_rating = "דוחות הדירוג של Google Play לא נקראו: " + String(d.rating && (d.rating.why || d.rating.error) || "אין נתון").slice(0, 120); }

  // 7. organic share (question 1): site checks from sources that are not our campaign links, out of site checks with a known source
  { const ORG = ["google", "search", "direct", "site", "share", "ai", "other"], B = W && W.bySource, seen = W && W.srcSeen || [false, false];
    const sc = (o, ks) => ks.reduce((a, k) => a + ((o && o[k] || [0, 0])[1]), 0), known = o => Object.keys(o || {}).filter(k => k !== "app" && k !== "unknown");
    const o0 = B ? sc(B[0], ORG) : null, m0 = B ? sc(B[0], known(B[0])) : null, o1 = B && seen[1] ? sc(B[1], ORG) : null, m1 = B && seen[1] ? sc(B[1], known(B[1])) : null;
    out.organic_q1 = { week_pct: m0 ? r1(o0 / m0 * 100) : null, prev_pct: m1 ? r1(o1 / m1 * 100) : null, organic_site_checks: o0, known_source_site_checks: m0, organic_site_checks_prev: o1,
      growth_pct: o1 ? r1((o0 - o1) / o1 * 100) : null, thresholds: "חלק 25% ומעלה, וצמיחה של 20% בשבוע", app_not_included: true };
    if (!m1) notes.organic_q1_prev = "המקור נמדד באתר מ-20.10: לשבוע הקודם אין מקור ידוע, ולכן גם אין צמיחה.";
    notes.organic_q1_ai = "מהקובץ של 6.12 עוזרי AI (המקור ai בלוח, מ-12.11) נספרים כאורגני, כמו בלוח. בקבצים של 15.11 עד 29.11 הם נשארו בחוץ, ולכן שם האחוז והצמיחה נמוכים מאלה של הלוח. להשוואה לשבועות האלה: לקרוא אותם מחדש מהלוח, לא מהקבצים הישנים."; }

  // 8. business leads (the business page's form, b2b_lead_submit) and magazine sign-ups
  { const M = W && W.money;
    const T = d.tests || {}, less = (v, t) => v == null ? null : Math.max(0, v - (t || 0));
    out.b2b_leads = { week: ev ? less(ge(E0, "b2b_lead_submit"), T.leads) : null, prev: ev ? less(ge(E1, "b2b_lead_submit"), T.leads_prev) : null, since_2026_10_01: M ? M.leads : null,
      newsletter_week: ev ? less(ge(E0, "newsletter_confirm"), T.newsletter) : null, newsletter_since_2026_10_01: M ? M.subscribers : null };
    if (T.leads || T.leads_prev || T.newsletter) { out.b2b_leads.tests_excluded = { leads: T.leads || 0, leads_prev: T.leads_prev || 0, newsletter: T.newsletter || 0 };
      notes.b2b_leads_tests = "שליחות בדיקה ידועות של הטפסים (KNOWN_TESTS בקוד /live) לא נספרות בשבוע, כמו ב-/live."; } }

  // 9. failures and slow checks (health): failures = ministry not answering, no answer, network error, our code, out of all attempts;
  // slow = over 5 seconds, of checks with a known duration
  { const fk = W && W.fails, t = o => o ? (o.source_down || 0) + (o.offline || 0) + (o.net_err || 0) + (o.js_err || 0) : null, at = E => ev ? ge(E, "car_lookup") + ge(E, "lookup_failed") : null;
    const f0 = fk ? t(fk[0]) : null, f1 = fk ? t(fk[1]) : null, a0 = at(E0), a1 = at(E1), GF = end ? S.goal("failures_pct", end) : null, r = f0 != null && a0 ? f0 / a0 * 100 : null;
    let s = f0 == null || !ev ? "nodata" : a0 < 50 ? "early" : S.band(r, GF, true); if (s === "bad" && f0 < 5) s = "warn";
    out.failure_pct = { week: r1(r), prev: f1 != null && a1 ? r1(f1 / a1 * 100) : null, failed: f0, attempts: a0, target_max: GF ? r1(GF[1]) : null, status: s };
    const DU = W && W.dur, sl = o => { if (!o) return null; const k = (o.lt2 || 0) + (o["2to5"] || 0) + (o["5to10"] || 0) + (o.gt10 || 0); return k ? { k, p: ((o["5to10"] || 0) + (o.gt10 || 0)) / k * 100 } : null; };
    const s0 = DU ? sl(DU[0]) : null, s1 = DU ? sl(DU[1]) : null;
    out.slow_pct = { week: s0 ? r1(s0.p) : null, prev: s1 ? r1(s1.p) : null, checks_with_duration: s0 ? s0.k : null, attention_above: 10, status: !s0 ? "nodata" : s0.k < 50 ? "early" : s0.p > 10 ? "warn" : "ok" }; }

  // 10. press links (CEO 12.11): the first press article, מלכת הכביש
  { const P = d.press;
    if (P && P.error) notes.press_queenoftheroad = "הקריאה של ההפניות מהכתבה נכשלה: " + P.error;
    else if (P) { const g = k => P.ev[k] || [0, 0];
      out.press_queenoftheroad = { from: P.from, to: P.to, partial: P.partial, site_visits_cloudflare: typeof P.cf_visits === "number" ? P.cf_visits : null,
        web_visitors_ga4: null, web_visits_ga4: null, site_checks: null, site_checkers: null, site_saves: null, app_installs_tagged: P.installs, sources: P.sources,
        camp_landings: g("camp.link_landing")[0], camp_checks: g("camp.car_lookup")[0] };
      notes.press_queenoftheroad = "השדות של גוגל אנליטיקס לאתר (web_visitors_ga4, web_visits_ga4, site_checks, site_checkers, site_saves) ריקים: אירועי האתר מגיעים לגוגל אנליטיקס בלי מקור ביקור (אין באתר תג גוגל), ולכן הם יכלו להראות רק אפס. ביקורים מהכתבה: site_visits_cloudflare; כניסות ובדיקות מהקישורים המתויגים: camp_landings ו-camp_checks. התקנות מהכתבה כמעט לא נמדדות: כפתור ההורדה באתר מסמן את המקור luchit.app, כך שקורא שהגיע לאתר ואז התקין נספר כאתר. app_installs_tagged סופר רק התקנות שהמקור שלהן נשאר queenoftheroad. מי שהגיע משיתוף של הכתבה בפייסבוק נספר כפייסבוק, לא כאן."
        + (P.cf_visits && P.cf_visits.error ? " Cloudflare לא ענה: " + P.cf_visits.error : ""); } }

  // 12. the save plan (CEO 24.11): saves by door per 100 checks (app, site) with the undo share; alerts by kind and week; saver vs non-saver
  // return at 7, 30 and 60 days on install weeks old enough for each window (strategy 24.11). Present once main has live-69; absent before.
  { const D = W && W.sdoor, A = W && W.alerts, R = W && W.retWin, sum = o => Object.values(o || {}).reduce((x, y) => x + y, 0), rr = x => x == null ? null : Math.round(x * 10) / 10;
    if (D) { const pf = (o, i) => ({ checks: o[i].checks, saves: sum(o[i].save), per_100_checks: o[i].checks ? rr(sum(o[i].save) / o[i].checks * 100) : null,
        by_door_per_100: Object.fromEntries(Object.entries(o[i].save).map(([k, v]) => [k, o[i].checks ? rr(v / o[i].checks * 100) : null])), unsave_share_pct: sum(o[i].save) ? rr(sum(o[i].unsave) / sum(o[i].save) * 100) : null });
      out.save_doors = { app: { week: pf(D.app, 0), prev: pf(D.app, 1) }, web: { week: pf(D.web, 0), prev: pf(D.web, 1) },
        android_web: null };
      notes.save_doors_android_web = "android_web ריק: אירועי האתר מגיעים לגוגל אנליטיקס בלי מערכת הפעלה, ולכן אי אפשר לספור שמירות באתר מאנדרואיד (הלוח הראה כאן תמיד אפס)."; }
    else notes.save_doors = "שמירות לפי דלת עוד לא נמדדות: הן נכנסות עם live-69 על main.";
    if (A) out.alerts = Object.fromEntries(Object.entries(A).map(([k, wk]) => [k, Object.fromEntries(Object.entries(wk).map(([w, v]) => [w, { sent: v[0], opened: v[1], devices: v[2], opens_per_sent: v[0] ? Math.round(v[1] / v[0] * 100) / 100 : null }]))]));
    // since live-79 the read gives counts only: the whole install weeks it covers, from the week of 21.10 to the last whose window is over
    const weeksOf = n => { const m = S.addD(R.end, 1 - n), w = new Date(m + "T12:00:00Z"), sun = S.addD(m, -((w.getUTCDay() + 6) % 7) - 1); return Math.max(0, Math.round((Date.parse(sun) - Date.parse("2026-10-18")) / 6048e5)); };
    if (R) { const x = o => o.s.n && o.ns.n && o.ns.back ? Math.round((o.s.back / o.s.n) / (o.ns.back / o.ns.n) * 100) / 100 : null;
      // how far the real ratio may be from the counted one (90%, on the logarithm of the ratio)
      const rng = o => { if (!x(o) || !o.s.back) return null; const r = (o.s.back / o.s.n) / (o.ns.back / o.ns.n), e = 1.645 * Math.sqrt(1 / o.s.back - 1 / o.s.n + 1 / o.ns.back - 1 / o.ns.n); return [r * Math.exp(-e), r * Math.exp(e)].map(v => Math.round(v * 100) / 100); };
      out.return_windows = Object.fromEntries([7, 30, 60].map(d => ["d" + d, R[d] ? { savers: R[d].s.n, savers_back: R[d].s.back, non_savers: R[d].ns.n, non_savers_back: R[d].ns.back, install_weeks: R[d].s.weeks ?? weeksOf(d), ratio_x: x(R[d]), ratio_range_90: rng(R[d]) } : null]));
      out.return_windows.reopen_line_x_30d = 1.5;
      notes.return_windows = "מכשירים חדשים בישראל שבדקו רכב, בשתי קבוצות לפי יום ההתקנה: savers שמרו רכב באותו יום, non_savers לא שמרו בו. שתי הקבוצות נספרות מהבדיקה הראשונה אל ביקור חדש בתוך 7, 30 או 60 ימים, רק בשבועות התקנה שעבר עליהם החלון כולו. ratio_range_90 הוא הטווח שבו היחס האמיתי נמצא בסבירות של 90%: כשהוא כולל 1, אין הוכחה שמי ששומר חוזר יותר."
        + (R.from ? " מהקובץ של 27.12 השתנו שני דברים, ולכן לא משווים לקבצים שלפניו: נספרות כל החזרות (עד אז חזרה בשבוע אחר משבוע ההתקנה לא נספרה), ו-non_savers הם כל מי שלא שמר ביום ההתקנה (עד אז רק מי שלא שמר אף פעם; מי ששמר מאוחר יותר חזר כדי לשמור, ובלעדיו היחס יצא גבוה מהאמת). הדשבורד שבאוויר מראה את השיטה הישנה עד הגרסה הבאה שלו." : ""); } }

  // 11. Google Play's own acquisition split (CEO 12.11, Sunday step 2d)
  { const Q = d.playSrc;
    if (Q && Q.error) notes.play_sources = "הקריאה של מקורות ההתקנות מ-Google Play נכשלה: " + Q.error;
    else if (Q) { out.play_sources = Q;
      notes.play_sources_scope = "play_sources הוא כל המדינות יחד (בקובץ לפי מקור אין עמודת מדינה), ו-installs.play הוא ישראל בלבד, מהקובץ לפי מדינה, כמו בלוח. לכן המספרים שלהם בדף החנות לא אמורים להיות שווים.";
      if (!Object.keys(Q.kinds).length) notes.play_sources = "בדוחות של Google Play לא נמצא קובץ מקורות לחודשים של החלון (רק לפי מדינה). files: כל הקבצים שנמצאו."; } }

  return { out, notes, end };
}

// error texts go into the file without anything that looks like a key (a long run of letters, digits, - and _)
const scrub = v => String(v).replace(/[A-Za-z0-9_-]{20,}/g, "***").slice(0, 300), scrubAll = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, scrub(v)]));
// the notes are this file's own sentences, with at most a short error inside: whole, and a field's name (no digit in it) stays readable
const noteAll = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [k, String(v).replace(/(?=[A-Za-z_-]*\d)[A-Za-z0-9_-]{20,}/g, "***").slice(0, 1500)]));
let raw = null;
const result = { generated: new Date().toISOString(), week: { from: addD(END, -6), to: END }, prev_week: { from: addD(END, -13), to: addD(END, -7) } };
try {
  const S = screenGoals(WJS); log("goals", true);
  let d;
  if (E.KPI_TEST_DATA) d = JSON.parse(fs.readFileSync(E.KPI_TEST_DATA, "utf8"));
  else { d = raw = await runWorker(); log("worker", true); }
  const k = kpis(d, S);
  if (k.end && k.end !== END && !E.KPI_TEST_DATA) throw new Error("the worker's week is not the week asked for");
  Object.assign(result, { source: { worker_build: d.build || null, main_sha: E.MAIN_SHA || null, how: "קוד לוח /live עצמו, על השבוע ראשון–שבת שהסתיים ב-" + END },
    kpis: k.out, goals: d.goalsLive || null, notes: noteAll(k.notes), fields: FIELDS, errors: scrubAll(d.errors), play_status: d.play || null });
  // one target per metric, the board's (CEO read 29.11). Since 1.12 (Dudu): one weekly goal, car checks on the road to the 31.3 go-on line;
  // installs and shares are watched with no goal; failures and slow checks are fixed health lines. A status or a target comes only from the
  // board's judgment of this same week (wk = the file's Sunday): before the board's Sunday run (after 09:00 Israel) its last judgment is the
  // week before, and is not this week's
  const GI = result.goals && Array.isArray(result.goals.items) ? Object.fromEntries(result.goals.items.map(i => [i.k, i])) : {};
  const KP = result.kpis || {}, W0 = result.week.from, same = g => !!g && g.wk === W0, pending = [];
  { const g = GI.checks, o = KP.weekly_checks, gl = result.goals && result.goals.gl && result.goals.gl.checks;
    if (o) { o.target_calib = o.target; o.target = null; o.pct_of_target = null;
      if (same(g)) { o.status = g.s; if (g.tgt != null) { o.target = { base: g.tgt, from: "goals" }; o.pct_of_target = o.week != null ? Math.round(o.week / g.tgt * 100) : null; } }
      else { o.status = "pending"; pending.push("weekly_checks"); }
      const h4 = (g && g.hist || []).slice(-4).map(x => x[1]).filter(v => typeof v === "number").sort((a, b) => a - b), m4 = h4.length >> 1;
      o.road = g && g.road ? { ...g.road, turn: gl ? gl.turn : null, cw: g.cw, now: g.now, anchor: g.a, anchor_week: g.aw, anchor_weeks: g.aws, med: g.med,
        need_from: h4.length ? Math.round((h4.length % 2 ? h4[m4] : (h4[m4 - 1] + h4[m4]) / 2) * 10) / 10 : null, judged_week: g.wk || null, pending: !same(g), why: g.why || null, red: g.red || null } : null;
      // the 31.3 decision reads the week 21-27.3.2027, the last that is over and counted by then; up to live-78 the dashboard aims one week later and so
      // asks for a little less growth than is needed. The file always says the weeks and the growth to the week that is read
      const DW = "2027-03-21"; if (o.road && o.road.need_from && o.road.go && g.wk && g.wk < DW) { const n = Math.round((Date.parse(DW) - Date.parse(g.wk)) / 6048e5);
        Object.assign(o.road, { decision_week: DW, weeks_to_decision: n, need_to_decision: Math.max(0, Math.round(((o.road.go / o.road.need_from) ** (1 / n) - 1) * 1000) / 10), stay_to_decision: gl && gl.turn ? Math.max(0, Math.round(((gl.turn / o.road.need_from) ** (1 / n) - 1) * 1000) / 10) : null });
        if (o.road.weeks !== n) (result.notes ||= {}).road = "הצמיחה שצריך היא need_to_decision, עד השבוע שההכרעה של 31.3 קוראת (21.3 עד 27.3). need ו-weeks הם מה שהדשבורד שבאוויר מראה, והוא מכוון לשבוע אחד אחריו, ולכן נמוך במעט ממה שצריך."; } } }
  for (const [gk, kk, tf] of [["installs", "installs", "target"], ["share", "share", "target_per_100"]]) {
    const g = GI[gk], o = KP[kk]; if (!o) continue;
    o.watch = true; o[tf] = null; for (const f of ["pct_of_target", "plan", "base_week", "calib_ratio"]) if (f in o) o[f] = null;
    o.status = o.status === "nodata" ? "nodata" : same(g) && g.s === "early" ? "early" : "ref";
    o.board = g ? { wk: g.wk, v: g.v, lo: g.lo, hi: g.hi, hist: (g.hist || []).map(h => [h[0], h[1]]) } : null;
  }
  { const g = GI.fail, o = KP.failure_pct;
    if (o && same(g)) Object.assign(o, { status: g.s, target_max: g.tgt, red_above: g.bad, range_90: g.lo != null ? [g.lo, g.hi] : null });
    else if (o && o.status !== "nodata") { o.status = "pending"; pending.push("failure_pct"); } }
  { const g = GI.slow, o = KP.slow_pct;
    if (o && same(g)) o.status = g.s; else if (o && o.status !== "nodata") { o.status = "pending"; pending.push("slow_pct"); } }
  result.notes = { ...(result.notes || {}), targets: "יעד אחד לכל מדד, של הלוח: weekly_checks נשפט מול הקו ל-31.3 (road) ומול היעד של השבוע שנשפט (target); installs ו-share במעקב בלי יעד מאז 1.12 (watch, status ref), ולכן אין להם יעד, אחוז מהיעד או קו תוכנית; failure_pct ו-slow_pct לפי קווי הבריאות של הלוח. היעד המכויל הישן של הבדיקות נשמר ב-target_calib להשוואה בלבד." };
  if (Array.isArray(d.cut) && d.cut.length) result.notes.cut = "דוחות של גוגל אנליטיקס שנחתכו במגבלת השורות שלהם, ולכן אולי חסרות בהם השורות הנדירות (למשל פניות עסקיות): " + d.cut.join(", ");
  if (GI.ret7x) result.notes.ret7x = "ret7x (חזרה תוך 7 ימים: שומרים מול לא שומרים) הוא קו החלטה בלי צבע מאז 29.11. אדום שמופיע בו (s, red או hist) שייך לשבועות שנשפטו לפני 29.11 ואינו חריגה חדשה; לא לדווח עליו כאדום.";
  if (pending.length) result.notes.goals_pending = (result.goals && !result.goals.none && !result.goals.error ? "הלוח עוד לא שפט את השבוע שמתחיל ב-" + W0 + " (השיפוט האחרון שלו: " + ((GI.checks && GI.checks.wk) || "אין") + ")" : "היעדים של הלוח לא נקראו") + ": ל-" + pending.join(", ") + " אין יעד או סטטוס בהרצה הזו. להריץ שוב אחרי ריצת יום ראשון של הלוח (אחרי 09:00 בישראל).";
  for (const [kk, v] of Object.entries(k.out)) console.log("kpi." + kk, v == null ? "empty" : "ok");
} catch (e) { result.error = scrub(e.message || e); log("kpis", false, scrub(e.message || e)); }

if (E.KPI_TEST_DATA) { console.log(JSON.stringify(result, null, 1)); process.exit(0); }
encryptTo(Buffer.from(JSON.stringify(result, null, 1)), "out/kpi.enc.json");
// the part of /live's data the numbers came from (encrypted), to check the mapping offline (KPI_TEST_DATA)
if (raw) encryptTo(Buffer.from(JSON.stringify({ build: raw.build, play: raw.play, stats: raw.stats, rating: raw.rating, weekly: raw.weekly, errors: scrubAll(raw.errors) })), "out/live.enc.json");
// the decision brief (decision-brief.mjs, strategy): the same data in clear, only to the runner's temp folder, never a branch or the log
if (E.RAW_OUT) fs.writeFileSync(E.RAW_OUT, JSON.stringify({ kpi: result, live: raw ? { build: raw.build, play: raw.play, stats: raw.stats, rating: raw.rating, weekly: raw.weekly } : null }));
console.log("written, encrypted", result.error ? "(with an error)" : "");
