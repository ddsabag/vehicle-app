// Read-only probe for the paid fleet check (product's questions to the data thread, 21.12.2026): how fast data.gov.il can be read from a
// runner, whether one request per register can answer a whole list, and what the site's own list check does at a browser's pace.
// Runs in inspect.yml (script=site-fleet-pace.mjs; a "site-" name gets Chromium). The report is PUBLIC: plates are sampled inside the runner
// and never printed in any form, and every line is a count or a timing.
//  1. sample   active cars from a few model years, and a few cars from each rare register
//  2. single   each register asked per plate the way index.html's byPlate asks (one request; the two text archives in three forms),
//              kept under LIMIT requests a minute like the audit bots (site-data-audit.mjs): answer times and kinds
//  3. batch    the same registers asked once for the whole group with a list filter ({"mispar_rechev":[...]}); each plate's rows compared
//              with its own single answer; then bigger lists (timing, size, URL length)
//  4. paced    the site's own fetchVehicle + bulkRow (this checkout's index.html in Chromium), one car at a time, a car starting only when
//              the last minute has room for its requests: the pace a server run would keep
//  5. browser  the site's own free list check (runBulk, three cars at a time) on the same cars, as a browser runs it today
// QUERIES: seed=2112;n=40;rare=5;big=200;page=50;limit=55;appslot=16;phases=single|batch|big|paced|browser;again=0 (all optional).
// rsel=cancel2010|cancel2000;rper=5: the rare cars on the page come only from these registers, this many from each (default: 2 from each, 10 at most)
// To check a branch's list check against the car page: phases=paced|browser;n=90;again=1 (the verdict line says PASS or FAIL)
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const OPTS = Object.fromEntries(String(process.env.QUERIES || "").split(/[;,]\s*(?=[a-z]+=)/).map(s => s.split("=")).filter(a => a[0]).map(([k, ...v]) => [k.trim(), v.join("=").trim()]));
const SEED = String(OPTS.seed || "2112"), NACT = Number(OPTS.n || 40), NRARE = Number(OPTS.rare || 5), NBIG = Number(OPTS.big || 200);
const PAGE_N = Number(OPTS.page || 50), APPSLOT = Number(OPTS.appslot || 16), GAP = Number(OPTS.gap || 450);
let LIMIT = Number(OPTS.limit || 55);
// phases=single|batch|big|paced|browser (default all; sampling always runs). again=1: a second list of other cars right after the first
const PH = new Set(String(OPTS.phases || "single|batch|big|paced|browser").split(/[|+ ]/).filter(Boolean)), AGAIN = Number(OPTS.again || 0);
const html = fs.readFileSync("index.html", "utf8");
const block = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SETS = [...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"[^}]*?\}/g)].map(m => ({key: m[1], id: m[2], field: (m[0].match(/field:"([^"]+)"/) || [])[1] || "mispar_rechev", pad: /pad:true/.test(m[0])}));
const SET = k => SETS.find(s => s.key === k);
const RARE = ["moto", "heavy", "inactive", "inactive2", "cancel", "cancel2010", "cancel2000"];
const RPICK = OPTS.rsel ? String(OPTS.rsel).split(/[|+ ]/).filter(k => RARE.includes(k)) : RARE, RPER = Number(OPTS.rper || 2);
const EVERY = SETS.filter(s => !RARE.includes(s.key));   // asked for every car (fetchVehicle: active, import, public and the extras)
const API = "https://data.gov.il/api/3/action/datastore_search";
const sleep = ms => new Promise(r => setTimeout(r, ms));
function fnv(s) { let h = 0x811c9dc5; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
const pick = (k, n) => n > 0 ? fnv(SEED + ":" + k) % n : 0;
const clean = s => String(s || "").replace(/\d{5,}/g, "<n>").replace(/\s+/g, " ").slice(0, 160);
const qt = (a, p) => { const s = a.slice().sort((x, y) => x - y); return s[Math.min(s.length - 1, Math.floor(p * s.length))]; };
const dist = a => a.length ? `n=${a.length} p50=${qt(a, .5)} p90=${qt(a, .9)} p99=${qt(a, .99)} max=${Math.max(...a)}` : "n=0";
const mean = a => a.length ? Math.round(10 * a.reduce((x, y) => x + y, 0) / a.length) / 10 : 0;
// FLEET_LOCAL_MOCK (a module path) only tests this harness in a container that cannot reach data.gov.il; it is never set on the runner
const MOCK = process.env.FLEET_LOCAL_MOCK ? await import(process.env.FLEET_LOCAL_MOCK) : null;
if (MOCK) { const real = globalThis.fetch; globalThis.fetch = async (u, o) => /data\.gov\.il/.test(String(u)) ? MOCK.node(String(u)) : real(u, o); }

/* ---------- one request at a time, under one sliding one-minute window (every request to data.gov.il, the page's too) ---------- */
const HITS = []; let lastReq = 0, coolUntil = 0;
const inWin = () => { const t = Date.now() - 60000; while (HITS.length && HITS[0] < t) HITS.shift(); return HITS.length; };
async function slot(n = 1) { for (;;) { if (inWin() + n <= LIMIT || !HITS.length) return; await sleep(Math.max(250, HITS[0] + 60000 - Date.now() + 50)); } }
const cool = ms => { coolUntil = Math.max(coolUntil, Date.now() + ms); };
const ST = {req: 0, ok: 0, s403: 0, s429: 0, s5xx: 0, html: 0, timeout: 0, net: 0, ckan: 0}, MS = {}, KB = {}, BERR = [];
async function get(params, tag, tries = 3) {
  let last = "";
  for (let a = 0; a < tries; a++) {
    if (coolUntil > Date.now()) await sleep(coolUntil - Date.now());
    await slot(1);
    const w = lastReq + GAP - Date.now(); if (w > 0) await sleep(w);
    lastReq = Date.now(); HITS.push(lastReq); ST.req++;
    const t0 = Date.now(); let r, body;
    try {
      r = await fetch(API + "?" + new URLSearchParams(params), {headers: {Accept: "application/json", "User-Agent": "luchit-fleet-probe/1.0"}, signal: AbortSignal.timeout(30000)});
      body = await r.text();
    } catch (e) { if (/timeout|abort/i.test(e.name + " " + e.message)) ST.timeout++; else ST.net++; last = e.name; await sleep(2000 * (a + 1)); continue; }
    const ms = Date.now() - t0;
    if (r.status === 403 || r.status === 429) { ST["s" + r.status]++; last = "HTTP " + r.status; LIMIT = Math.max(30, Math.round(LIMIT * 0.9)); cool(60000); continue; }
    if (r.status >= 500) { ST.s5xx++; last = "HTTP " + r.status; await sleep(5000 * (a + 1)); continue; }
    let j = null; try { j = JSON.parse(body); } catch {}
    if (!j) { ST.html++; last = "not JSON (HTTP " + r.status + ")"; cool(60000); continue; }
    if (!r.ok || !j.success) { ST.ckan++; return {error: `HTTP ${r.status} ${clean(JSON.stringify(j.error || {}))}`}; }
    ST.ok++; (MS[tag] = MS[tag] || []).push(ms); (KB[tag] = KB[tag] || []).push(Math.round(body.length / 1024));
    return j.result;
  }
  return {error: "gave up: " + last};
}

/* ---------- 1. sample ---------- */
const t00 = Date.now();
console.log(`fleet probe ${new Date().toISOString().slice(0, 16)} UTC: seed ${SEED}, ${NACT} active cars, ${NRARE} per rare register, lists of ${NBIG}, ${PAGE_N} cars on the page; ${LIMIT} requests a minute, ${GAP} ms apart; phases ${[...PH].join("|")}${AGAIN ? ", a second list" : ""}`);
const seen = new Set(), ACT = [], RARE_P = {};
const add = (arr, v) => { v = String(v ?? "").trim().replace(/^0+(?=\d{5})/, ""); if (/^\d{5,8}$/.test(v) && !seen.has(v)) { seen.add(v); arr.push(v); return true; } return false; };
const act = SET("active");
for (let i = 0; ACT.length < NACT && i < 3 * Math.ceil(NACT / 5); i++) {
  const y = 2010 + (i % 8) * 2;   // 2010 to 2024, every other year
  const t = await get({resource_id: act.id, filters: JSON.stringify({shnat_yitzur: y}), limit: "0"}, "sample");
  if (t.error || !t.total) continue;
  const r = await get({resource_id: act.id, filters: JSON.stringify({shnat_yitzur: y}), limit: "5", offset: String(pick("a" + i, Math.max(1, t.total - 5))), fields: "mispar_rechev"}, "sample");
  for (const x of r.records || []) if (ACT.length < NACT) add(ACT, x.mispar_rechev);
}
for (const k of RARE) {
  const s = SET(k); RARE_P[k] = []; if (!RPICK.includes(k)) continue;
  const t = await get({resource_id: s.id, limit: "0"}, "sample"); if (t.error || !t.total) continue;
  const r = await get({resource_id: s.id, limit: String(NRARE), offset: String(pick("r" + k, Math.max(1, t.total - NRARE))), fields: s.field}, "sample");
  for (const x of r.records || []) add(RARE_P[k], x[s.field]);
}
console.log(`sampled: ${ACT.length} active, ${RARE.map(k => `${k} ${RARE_P[k].length}`).join(", ")}`);

/* ---------- 2. single: the page's own requests ---------- */
const forms = (s, p) => s.pad ? [...new Set([p, p.padStart(7, "0"), p.padStart(8, "0")])] : [p];
async function single(s, p) {
  for (const v of forms(s, p)) {
    const r = await get({resource_id: s.id, filters: JSON.stringify({[s.field]: v}), limit: "100"}, "single");
    if (r.error) return {error: r.error};
    if (r.records.length) return {rows: r.records, form: v};
  }
  return {rows: []};
}
const ONE = {};   // set key -> plate -> rows
if (PH.has("single")) {
  const tS = Date.now();
  for (const s of EVERY) { ONE[s.key] = {}; for (const p of ACT) ONE[s.key][p] = await single(s, p); }
  for (const k of RARE) { const s = SET(k); ONE[k] = {}; for (const p of RARE_P[k]) ONE[k][p] = await single(s, p); }
  const nSingle = (MS.single || []).length, minS = (Date.now() - tS) / 60000;
  console.log(`\n== single requests (the page's own, one per register and plate) ==\n${nSingle} answered in ${minS.toFixed(1)} min (${Math.round(nSingle / minS)} a minute); answer ms ${dist(MS.single || [])}; size KB ${dist(KB.single || [])}`);
  console.log(`so far: ${JSON.stringify(ST)}`);
}

/* ---------- 3. batch: one request for the whole group ---------- */
const FT = {};
async function batch(s, plates, tag) {
  const vals = [...new Set(plates.flatMap(p => forms(s, p)))];
  for (const [kind, list] of [["text", vals], ["number", vals.map(Number)]]) {
    if (kind === "number" && s.pad) break;   // the padded archives keep the plate as text
    const params = {resource_id: s.id, filters: JSON.stringify({[s.field]: list}), limit: "10000"};
    const r = await get(params, tag);
    if (r.error) { BERR.push(`${s.key} ${kind} list of ${plates.length}: ${r.error}`); continue; }
    const f = (r.fields || []).find(x => x.id === s.field); if (f) FT[s.key] = f.type;
    return {rows: r.records, total: r.total, kind, url: (API + "?" + new URLSearchParams(params)).length};
  }
  return {error: true};
}
function mine(s, rows, p) {
  const text = /text|char/i.test(FT[s.key] || "");
  for (const v of forms(s, p)) { const m = rows.filter(r => text ? String(r[s.field]) === v : Number(r[s.field]) === Number(v)); if (m.length) return m; }
  return [];
}
const byId = rows => rows.slice().sort((a, b) => (a._id || 0) - (b._id || 0));
if (PH.has("single") && PH.has("batch")) {
console.log(`\n== one request per register for the whole group (list filter), each plate compared with its own answer ==`);
const CMP = [];
for (const [s, plates] of [...EVERY.map(s => [s, ACT]), ...RARE.map(k => [SET(k), RARE_P[k]])]) {
  if (!plates.length) continue;
  const b = await batch(s, plates, "batch");
  if (b.error) { CMP.push(`${s.key}: the list was refused`); continue; }
  let same = 0, order = 0, diff = 0, skip = 0, withRows = 0;
  for (const p of plates) {
    const o = ONE[s.key][p]; if (!o || o.error) { skip++; continue; }
    const m = mine(s, b.rows, p); if (o.rows.length) withRows++;
    if (JSON.stringify(m) === JSON.stringify(o.rows)) same++;
    else if (JSON.stringify(byId(m)) === JSON.stringify(byId(o.rows))) order++;
    else diff++;
  }
  CMP.push(`${s.key.padEnd(10)} ${String(plates.length).padStart(3)} plates (${withRows} with rows): same ${same}, same rows in another order ${order}, different ${diff}, no single answer ${skip}; list as ${b.kind}, column ${FT[s.key] || "?"}, rows ${b.rows.length} of total ${b.total}${b.total > b.rows.length ? " CUT" : ""}, URL ${b.url} chars`);
}
CMP.forEach(l => console.log(l));
console.log(`batch answer ms ${dist(MS.batch || [])}; size KB ${dist(KB.batch || [])}`);
if (BERR.length) console.log("refused lists:\n  " + BERR.join("\n  "));
}

// bigger lists: timing, size and URL length only (consecutive rows of the active register: no single answers to compare)
if (PH.has("big")) {
const BIG = [], actTotal = (await get({resource_id: act.id, limit: "0"}, "sample")).total || 0;
for (let i = 0; BIG.length < NBIG + 200 && i < 12; i++) {
  const r = await get({resource_id: act.id, limit: "50", offset: String(pick("b" + i, Math.max(1, actTotal - 50))), fields: "mispar_rechev"}, "sample");
  for (const x of r.records || []) add(BIG, x.mispar_rechev);
}
console.log(`\n== bigger lists (${BIG.length} more active cars sampled) ==`);
for (const s of EVERY) {
  const b = await batch(s, BIG.slice(0, NBIG), "big");
  console.log(b.error ? `${s.key}: list of ${NBIG} refused` : `${s.key.padEnd(10)} list of ${Math.min(NBIG, BIG.length)}: rows ${b.rows.length} of total ${b.total}${b.total > b.rows.length ? " CUT" : ""}, ${b.kind}, URL ${b.url} chars, ${(MS.big || []).slice(-1)[0]} ms, ${(KB.big || []).slice(-1)[0]} KB`);
}
for (const n of [100, 400]) {
  const s = SET("owners"), b = await batch(s, BIG.slice(0, n), "big" + n);
  console.log(b.error ? `owners list of ${n}: refused` : `owners     list of ${Math.min(n, BIG.length)}: rows ${b.rows.length} of total ${b.total}${b.total > b.rows.length ? " CUT" : ""}, URL ${b.url} chars, ${(MS["big" + n] || []).slice(-1)[0]} ms, ${(KB["big" + n] || []).slice(-1)[0]} KB`);
}
if (BERR.length) console.log("refused lists so far: " + BERR.length);
console.log(`requests so far: ${JSON.stringify(ST)}; window limit now ${LIMIT}`);
}

/* ---------- 4 and 5. the site's own code in Chromium ---------- */
const BLOCK = /cloudflareinsights|google-analytics|googletagmanager|doubleclick|googlesyndication|facebook\.(com|net)|clarity\.ms|hotjar|luchit\.app\/api\/e/;
const root = process.cwd();
const TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain"};
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  const f = path.join(root, p);
  if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, {"content-type": TYPES[path.extname(f)] || "application/octet-stream"}); fs.createReadStream(f).pipe(res);
});
await new Promise(r => server.listen(0, "127.0.0.1", r)); server.unref();
const BASE = `http://127.0.0.1:${server.address().port}/`;
const {chromium} = await import("playwright");
const browser = await chromium.launch(process.env.FLEET_CHROME ? {executablePath: process.env.FLEET_CHROME} : {});
const ctx = await browser.newContext({viewport: {width: 1100, height: 900}, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block"});
await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("reviewAsked", "1"); } catch {} });
await ctx.route("**/*", route => BLOCK.test(route.request().url()) ? route.abort() : route.continue());
if (MOCK) await ctx.route(/data\.gov\.il/, route => MOCK.route(route));   // local harness test only
const NET = {n: 0, times: [], st: {}, failed: 0}, PERR = [];
async function openPage() {
  const page = await ctx.newPage();
  page.on("request", r => { if (/data\.gov\.il/.test(r.url())) { NET.n++; NET.times.push(Date.now()); HITS.push(Date.now()); } });
  page.on("response", r => { if (/data\.gov\.il/.test(r.url())) { const k = String(r.status()); NET.st[k] = (NET.st[k] || 0) + 1; } });
  page.on("requestfailed", r => { if (/data\.gov\.il/.test(r.url())) NET.failed++; });
  page.on("pageerror", e => PERR.push(clean(String(e))));
  await page.goto(BASE, {waitUntil: "domcontentloaded", timeout: 30000});
  await page.waitForFunction(() => typeof fetchVehicle === "function" && typeof runBulk === "function" && typeof bulkRow === "function" && !!document.querySelector("#out"), null, {timeout: 30000});
  await page.waitForTimeout(1500);
  return page;
}
const kindOf = r => !r ? "none" : r.err ? "error" : r.nf === "לא נמצא" ? "notfound" : r.nf ? "notchecked" : ["ok", "warn", "bad"][r.lvl] || "?";
const tally = rows => { const t = {}; for (const r of rows) { const k = kindOf(r); t[k] = (t[k] || 0) + 1; } return JSON.stringify(t); };
// the row's fields as the table, the CSV and the PDF show them (bulkRow, bulkTable, bulkCsv)
const KEYS = ["nf", "lvl", "status", "test", "days", "cell", "recalls", "owners", "km", "year", "title", "first", "recallUnknown"];
const val = (o, k) => k === "recallUnknown" ? !!o[k] : o[k] ?? "";
const sig = r => r && !r.err ? JSON.stringify(KEYS.map(k => val(r, k))) : "";
const peak = times => { let m = 0, j = 0; const t = times.slice().sort((a, b) => a - b); for (let i = 0; i < t.length; i++) { while (t[i] - t[j] > 60000) j++; m = Math.max(m, i - j + 1); } return m; };
const stDelta = (a, b) => Object.fromEntries(Object.keys(b).map(k => [k, b[k] - (a[k] || 0)]).filter(([, v]) => v));
const RSEL = RPICK.flatMap(k => RARE_P[k].slice(0, RPER)).slice(0, 10);
const CARS = [...ACT.slice(0, PAGE_N - RSEL.length), ...RSEL], CARS2 = ACT.slice(PAGE_N - RSEL.length, PAGE_N - RSEL.length + PAGE_N);

const PACED = {};
if (PH.has("paced")) {
console.log(`\n== the site's own check, one car at a time, a car starting when the last minute has room for ${APPSLOT} requests (server pace) ==`);
const page = await openPage();
const perCar = [], carMs = [], st0 = {...NET.st}, f0 = NET.failed, n0 = NET.n, tP = Date.now();
for (const p of CARS) {
  if (coolUntil > Date.now()) await sleep(coolUntil - Date.now());
  await slot(APPSLOT);
  const a = NET.n, c0 = Date.now();
  PACED[p] = await page.evaluate(async p => { try { return bulkRow(await fetchVehicle(p)); } catch (e) { return {err: (e && e.name) || "error"}; } }, p).catch(e => ({err: "harness"}));
  perCar.push(NET.n - a); carMs.push(Date.now() - c0);
}
const minP = (Date.now() - tP) / 60000;
console.log(`${CARS.length} cars in ${minP.toFixed(1)} min (${(CARS.length / minP).toFixed(1)} a minute, so 1,000 cars in about ${Math.round(1000 / (CARS.length / minP))} min); outcomes ${tally(Object.values(PACED))}`);
console.log(`ministry requests per car ${dist(perCar)} (mean ${mean(perCar)}); ms per car ${dist(carMs)}; answers ${JSON.stringify(stDelta(st0, NET.st))}, failed ${NET.failed - f0}, total ${NET.n - n0}; peak in one minute ${peak(NET.times.filter(t => t >= tP))}`);
await page.close();
}

async function runList(cars, label) {
  const pg = await openPage();
  const st1 = {...NET.st}, f1 = NET.failed, n1 = NET.n, tB = Date.now();
  const out = await pg.evaluate(async plates => {
    renderBulk(); document.querySelector("#bulkIn").value = plates.join("\n");
    const t = performance.now(); await runBulk(document.querySelector('[data-act="bulkRun"]'));
    return {ms: Math.round(performance.now() - t), rows: BULK.map(r => ({...r}))};
  }, cars).catch(e => ({error: clean(e.message)}));
  await pg.close();
  if (out.error) { console.log(`${label}: harness ${out.error}`); return null; }
  const r = {of: cars.length, n: out.rows.length, dup: out.rows.length - new Set(out.rows.map(x => x.plate)).size, notChecked: out.rows.filter(x => kindOf(x) === "notchecked").length,
    req: NET.n - n1, peak: peak(NET.times.filter(t => t >= tB)), failed: NET.failed - f1, rows: out.rows};
  console.log(`${label}: ${r.n} rows for ${r.of} cars (${r.dup} twice) in ${(out.ms / 1000).toFixed(0)} s; outcomes ${tally(out.rows)}; ministry requests ${r.req}, peak in one minute ${r.peak}; answers ${JSON.stringify(stDelta(st1, NET.st))}, failed ${r.failed}`);
  return r;
}
// each list row against the same car's row from the car page's own code (fetchVehicle with everything, bulkRow), field by field; no value is printed
function compare(rows) {
  const c = {same: 0, differ: 0, notCheckedHere: 0, noRef: 0, by: {}};
  for (const r of rows) {
    const p = PACED[r.plate];
    if (kindOf(r) === "notchecked") { c.notCheckedHere++; continue; }
    if (!p || p.err || kindOf(p) === "notchecked") { c.noRef++; continue; }
    if (sig(r) === sig(p)) { c.same++; continue; }
    c.differ++; for (const k of KEYS) if (JSON.stringify(val(r, k)) !== JSON.stringify(val(p, k))) c.by[k] = (c.by[k] || 0) + 1;
  }
  return c;
}
if (PH.has("browser")) {
  console.log(`\n== the site's free list check as a browser runs it (runBulk on this checkout), ${CARS.length} cars, after a quiet minute ==`);
  await sleep(65000);
  const one = await runList(CARS, "list 1");
  if (one && PH.has("paced")) {
    const c = compare(one.rows);
    console.log(`list 1 against the car page's code: same row ${c.same}, a different row ${c.differ}${c.differ ? " " + JSON.stringify(c.by) : ""}, not checked in the list ${c.notCheckedHere}, no reference row ${c.noRef}`);
    const pass = one.n === one.of && !one.dup && !one.notChecked && !c.differ && !c.noRef;
    console.log(`VERDICT list 1: ${pass ? "PASS" : "FAIL"} (checked ${one.of - one.notChecked} of ${one.of}, rows ${one.n}, twice ${one.dup}, differing rows ${c.differ}, peak ${one.peak} requests a minute, failed requests ${one.failed})`);
  }
  if (AGAIN && CARS2.length) {
    console.log(`\n== a second list of ${CARS2.length} other cars right after the first (a business checking list after list) ==`);
    const two = await runList(CARS2, "list 2");
    if (two) console.log(`VERDICT list 2: ${two.n === two.of && !two.dup && !two.notChecked ? "PASS" : "FAIL"} (checked ${two.of - two.notChecked} of ${two.of}, rows ${two.n}, twice ${two.dup}, peak ${two.peak} requests a minute, failed requests ${two.failed})`);
  }
}
await browser.close();
if (PERR.length) console.log(`page errors: ${PERR.length} (${[...new Set(PERR)].slice(0, 3).join(" | ")})`);
console.log(`\ndone in ${((Date.now() - t00) / 60000).toFixed(1)} min; my own requests ${JSON.stringify(ST)}`);
process.exit(0);
