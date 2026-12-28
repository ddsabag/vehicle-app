// One person before and after an upgrade of the app (round 2, item 3, 25.12.2026). fill() uses the old version by its screens: checks three cars,
// saves two, gives one a nickname, a service, a reading, two papers, a purchase list and settings of its own. find() then looks for each of these on
// the screens of the new version, by what is written there. snap() copies what the phone keeps, so that before and after can be compared key by key.
// The registers are made up (answer()), the same ones for the page and for the app's own background check. Example plates only.
const A = "4444444", B = "11122233", C = "33344455";
const NICK = "הרכב של אמא", PNG1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const p2 = (n) => String(n).padStart(2, "0");
const plus = (t0, n) => { const d = new Date(t0 + n * 864e5); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`; };
const he = (ymd) => { const [y, m, d] = ymd.split("-"); return `${+d}.${+m}.${y}`; };
const ID = { active: "053cea08", owners: "bb2355dc", recall: "36bf1404", tech: "56063a99" };
// t0: the day the story begins (a time in ms). later: what the registers learn after the upgrade (a recall that was not fixed, a new owner)
function registers(t0, later = {}) {
  const car = (p, o) => ({ _id: 1, mispar_rechev: Number(p), tozeret_cd: 413, sug_degem: "P", tozeret_nm: "טויוטה יפן", degem_cd: 77, degem_nm: "ZRE172", ramat_gimur: "SUN", ramat_eivzur_betihuty: 4, kvutzat_zihum: 9, shnat_yitzur: 2019, degem_manoa: "2ZR",
    mivchan_acharon_dt: plus(t0, -339), tokef_dt: plus(t0, 26), baalut: "פרטי", misgeret: "TESTVIN0000000001", tzeva_cd: 10, tzeva_rechev: "לבן", zmig_kidmi: "205/55R16", zmig_ahori: "205/55R16", sug_delek_nm: "בנזין", horaat_rishum: 1, moed_aliya_lakvish: "2019-5", kinuy_mishari: "COROLLA", ...o });
  const flags = { shinui_mivne_ind: 0, gapam_ind: 0, shnui_zeva_ind: 0, shinui_zmig_ind: 0 };
  const own = (p, list) => list.map(([d, b], i) => ({ _id: i + 1, mispar_rechev: Number(p), baalut_dt: d, baalut: b }));
  return {
    [ID.active]: [car(A, { ...flags }), car(B, { ...flags, tozeret_nm: "מאזדה יפן", kinuy_mishari: "CX-5", degem_nm: "KE", shnat_yitzur: 2020, moed_aliya_lakvish: "2020-2", tokef_dt: plus(t0, 200), mivchan_acharon_dt: plus(t0, -160), tzeva_rechev: "אדום" }),
      car(C, { ...flags, tozeret_nm: "סקודה צ'כיה", kinuy_mishari: "OCTAVIA", degem_nm: "5E", shnat_yitzur: 2018, moed_aliya_lakvish: "2018-8", tokef_dt: plus(t0, 230), mivchan_acharon_dt: plus(t0, -130), tzeva_rechev: "שחור" })],
    [ID.tech]: [{ _id: 1, mispar_rechev: Number(A), mispar_manoa: "", kilometer_test_aharon: 68000, rishum_rishon_dt: "2019-05-12", ...flags, mkoriut_nm: "מקורי" }],
    [ID.owners]: [...own(A, [[201905, "פרטי"], [202203, "פרטי"], ...(later.owner ? [[+plus(t0, 7).slice(0, 7).replace("-", ""), "פרטי"]] : [])]), ...own(B, [[202002, "פרטי"]]), ...own(C, [[201808, "פרטי"]])],
    [ID.recall]: later.recall ? [{ _id: 1, MISPAR_RECHEV: Number(A), RECALL_ID: 99901, SUG_RECALL: "רגיל", TAARICH_PTICHA: plus(t0, -190) }] : [],
  };
}
const same = (a, b) => String(a == null ? "" : a).trim() === String(b == null ? "" : b).trim() || (String(a).trim() !== "" && String(b).trim() !== "" && Number(a) === Number(b));
function answer(u, rows) {
  const q = new URL(u, "http://x").searchParams, id = (q.get("resource_id") || "").slice(0, 8), limit = q.has("limit") ? +q.get("limit") : 100, off = +(q.get("offset") || 0);
  let f = {}; try { f = JSON.parse(q.get("filters") || "{}"); } catch {}
  if (limit === 0 && !Object.keys(f).length) return { success: true, result: { records: [], total: 120000 } };   // the register itself is not empty
  const all = (rows[id] || []).filter((r) => Object.entries(f).every(([k, v]) => (Array.isArray(v) ? v.some((x) => same(r[k], x)) : same(r[k], v))));
  return { success: true, result: { records: all.slice(off, off + limit), total: all.length, fields: [] } };
}
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const vis = (p, sel) => p.locator(sel).filter({ visible: true }).first();
const nav = (p, n) => p.click(`#bnav [data-nav="${n}"]`);
const seen = (p, sel = "body") => p.evaluate((s) => { const e = document.querySelector(s); return e ? e.innerText.replace(/[\u200e\u200f\u2066-\u2069]/g, "").replace(/[ \u00a0]+/g, " ") : ""; }, sel);
const until = async (f, ms = 12000) => { for (const t = Date.now(); Date.now() - t < ms; await wait(200)) if (await f().catch(() => false)) return true; return false; };
async function check(p, plate) {
  for (let i = 0; i < 3 && !(await p.locator("#plate").isVisible()); i++) { await nav(p, "search"); await wait(300); }
  await p.fill("#plate", plate); await p.press("#plate", "Enter");
  const want = plate.length === 7 ? `${plate.slice(0, 2)}-${plate.slice(2, 5)}-${plate.slice(5)}` : `${plate.slice(0, 3)}-${plate.slice(3, 5)}-${plate.slice(5)}`;
  if (!(await until(async () => (await seen(p)).includes(want) && await p.locator("#chead").isVisible() && !(await p.locator("#out [aria-busy=true]").count()), 20000))) throw new Error(`the car ${want} did not open: ${(await seen(p, "#out")).slice(0, 120)}`);
  await wait(1200);
}
// ---- the old version, by its screens (the same steps in 1.40.0 and in 1.41.0)
async function fill(p, { t0, log = () => {} }) {
  const step = async (what, f) => { try { await f(); log("filled: " + what); } catch (e) { throw new Error(`could not fill in "${what}": ${String(e.message).split("\n").slice(0, 3).join(" | ").slice(0, 300)}`); } };
  await step("the first car, saved", async () => { await check(p, A); await vis(p, '#chead [data-act="save"]').click(); await wait(500); });
  await step("its nickname", async () => { await p.click("#chead [data-act=cmenu]"); await p.click(".ch-menu [data-act=nickCar]"); await p.fill("#nickBar input", NICK); await p.press("#nickBar input", "Enter"); await wait(300); });
  await step("it is mine", async () => { await p.click("#chead [data-act=cmenu]"); await p.click(".ch-menu [data-act=mineMenu]"); await p.waitForSelector(".cf-quick [data-cf=svc]", { timeout: 8000 }); });
  await step("a service, and when the next one is due", async () => {
    for (const [type, days, km, cost, note] of [["טיפול תקופתי", -341, "61000", "1250", ""], ["בלמים", -10, "70500", "940", "רפידות קדמיות"]]) {
      await p.click(".cf-quick [data-cf=svc]"); await p.selectOption("#svcType", type); await p.fill("#svcDate", plus(t0, days)); await p.fill("#svcKm", km); await p.fill("#svcCost", cost); await p.fill("#svcNote", note); await p.click("[data-svc=save]"); await wait(400); }
    await p.click(".cf-quick [data-cf=km]"); await p.fill("#kmVal", "71200"); await p.click("[data-svc=km]"); await wait(300); });
  for (const [cat, n] of [["ביטוח", 25], ["רישיון רכב", 0]]) await step("a paper: " + cat, async () => {
    const was = await p.locator("#docList [data-docexp]").count();
    await p.click(".cf-quick [data-cf=doc]"); await p.selectOption("#docCat", { label: cat }).catch(async () => { await p.selectOption("#docCat", { index: 2 }); });
    await p.setInputFiles("#docFile", { name: "paper.png", mimeType: "image/png", buffer: Buffer.from(PNG1, "base64") });
    if (!(await until(async () => (await p.locator("#docList [data-docexp]").count()) > was, 9000))) throw new Error("the paper is not in the list");
    if (n) { await p.locator("#docList [data-docexp]").first().fill(plus(t0, n)); await wait(500); } });
  await step("a second car, saved", async () => { await check(p, B); await vis(p, '#chead [data-act="save"]').click(); await wait(500); });
  await step("a third one, only checked, with its purchase list begun", async () => {
    await check(p, C); await p.click(".tabs [data-tab=buy]"); await wait(400);
    await p.evaluate(() => document.querySelectorAll("#out details:not([open])").forEach((d) => { d.open = true; }));
    await vis(p, "#out [data-ck]").click(); await wait(300); });
  await step("dark, km per litre, a petrol price, no usage statistics", async () => {
    await nav(p, "search"); await vis(p, "#openSettings, #bnSet").click(); await p.click('[data-theme-choice="dark"]'); await p.click('[data-unit="kml"]'); await p.fill("#fuelPrice", "7.45"); await p.locator("#fuelPrice").evaluate((e) => e.blur());
    const s = p.getByLabel("שיתוף נתוני שימוש אנונימיים"); if (await s.isVisible()) { if (!await s.isChecked()) throw new Error("statistics are already off"); await s.uncheck(); } else if (p.url().includes("appassets")) throw new Error("no statistics switch in the app"); await p.click("#closeSettings"); });
  await step("one kind of alert off, and the second car's bell", async () => {
    await nav(p, "alerts"); await p.click("#out details.akinds > summary"); await p.locator('#out [data-kind="settlement"]').uncheck(); await p.click(`#out [data-bell="${B}"]`); await wait(300); });
}
// ---- what the phone keeps for the page
const snap = (p) => p.evaluate(async () => {
  const ls = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); ls[k] = localStorage.getItem(k); }
  const flat = async (v) => {
    if (v instanceof Blob) { const b = new Uint8Array(await v.arrayBuffer()); let h = 0; for (const x of b) h = (h * 31 + x) >>> 0; return `blob ${v.type} ${b.length} ${h}`; }
    if (v instanceof ArrayBuffer || ArrayBuffer.isView(v)) { const b = new Uint8Array(v.buffer || v); let h = 0; for (const x of b) h = (h * 31 + x) >>> 0; return `bytes ${b.length} ${h}`; }
    if (Array.isArray(v)) return Promise.all(v.map(flat));
    if (v && typeof v === "object") { const o = {}; for (const k of Object.keys(v).sort()) o[k] = await flat(v[k]); return o; }
    return v;
  };
  const idb = {};
  for (const name of ["luchitDocs", "luchitKeep"]) {
    const db = await new Promise((ok) => { const r = indexedDB.open(name); r.onsuccess = () => ok(r.result); r.onerror = () => ok(null); });
    if (!db) { idb[name] = "cannot open"; continue; }
    idb[name] = { version: db.version };
    for (const s of [...db.objectStoreNames]) {
      const all = (what) => new Promise((ok) => { const r = db.transaction(s).objectStore(s)[what](); r.onsuccess = () => ok(r.result); r.onerror = () => ok([]); });
      const keys = await all("getAllKeys"), vals = await all("getAll"), o = {}; for (let i = 0; i < keys.length; i++) o[JSON.stringify(keys[i])] = await flat(vals[i]); idb[name][s] = o;
    }
    db.close();
  }
  return { ls, idb, version: typeof APP_VERSION === "string" ? APP_VERSION : "?" };
});
// before and after, key by key: gone, changed, new. A value that is JSON is compared field by field, so an added field is told apart from a lost one
function compare(a, b) {
  const out = { gone: [], changed: [], added: [] };
  const val = (x) => { try { return JSON.parse(x); } catch { return x; } };
  const walk = (x, y, at) => {
    if (x && typeof x === "object" && y && typeof y === "object") {
      for (const k of Object.keys(x)) if (!(k in y)) out.gone.push(`${at}.${k} = ${JSON.stringify(x[k]).slice(0, 90)}`); else walk(x[k], y[k], `${at}.${k}`);
      for (const k of Object.keys(y)) if (!(k in x)) out.added.push(`${at}.${k} = ${JSON.stringify(y[k]).slice(0, 90)}`);
    } else if (JSON.stringify(x) !== JSON.stringify(y)) out.changed.push(`${at}: ${JSON.stringify(x)} -> ${JSON.stringify(y)}`.slice(0, 260));
  };
  for (const k of Object.keys(a.ls)) if (!(k in b.ls)) out.gone.push(`ls.${k} = ${a.ls[k].slice(0, 90)}`); else walk(val(a.ls[k]), val(b.ls[k]), `ls.${k}`);
  for (const k of Object.keys(b.ls)) if (!(k in a.ls)) out.added.push(`ls.${k} = ${b.ls[k].slice(0, 90)}`);
  walk(a.idb, b.idb, "idb");
  out.gone = out.gone.filter((x) => !/\.D\.cost\.wltp = /.test(x));   // a mark of the last check, worked out again at every check and left out when the model has no figure
  // how many cars of the version there are: asked at every check until 1.41.0 and written on no screen of it (c.gonePct is set there and read nowhere); not asked any more since c37a1b99b.
  // Only this field, and only in the kept copy of a check: it is no word or number of the person's own
  out.gone = out.gone.filter((x) => !/^ls\.carSnaps\.\d+\.D\.counts = /.test(x));
  return out;
}
// ---- the new version: is each thing on its screen, by its words. Returns [what, true or what is there instead]
async function find(p, { t0, shot = async () => {} }) {
  const got = [], say = (what, ok, there = "") => got.push([what, !!ok, ok ? "" : String(there).replace(/\s+/g, " ").slice(0, 200)]);
  const bad = /undefined|NaN|\[object|null|Invalid Date/, words = async (where) => { const t = await seen(p); const m = t.match(bad); say(`no broken word on ${where}`, !m, m && t.slice(Math.max(0, m.index - 60), m.index + 60)); return t; };
  const open = () => p.evaluate(() => { for (let i = 0; i < 3; i++) document.querySelectorAll("#out details:not([open])").forEach((d) => { d.open = true; }); });
  const act = async (what, f) => { try { await f(); return true; } catch (e) { say(what, false, "could not act: " + String(e.message).split("\n").slice(0, 2).join(" ")); return false; } };
  let t = await words("the first screen"); await shot("1-first");
  say("the first screen knows the person: a car checked before is on it", /4{2}-4{3}-4{2}|111-22-233|333-44-455|COROLLA|קורולה/i.test(t), t.slice(0, 200));
  say("dark, as chosen", await p.evaluate(() => { const c = getComputedStyle(document.body).backgroundColor.match(/\d+/g).map(Number); return c[0] + c[1] + c[2] < 200; }), await p.evaluate(() => getComputedStyle(document.body).backgroundColor));
  await act("my cars open", async () => { await nav(p, "cars"); await wait(900); }); t = await words("my cars"); await shot("2-cars"); await wait(2500); await shot("2-cars-3s-later");
  say("the nickname is in my cars", t.includes(NICK), t); say("both saved cars are there, and the one only checked is not among them", t.includes("111-22-233") && /44-444-44/.test(t), t);
  say("the licence that is about to end is told in my cars", /\d+ (?:ימים|יום)|חודש/.test(t), t);
  if (await act("the first car opens from my cars", async () => { await p.locator(`#out [data-open="${A}"]`).filter({ visible: true }).first().click(); await until(async () => p.locator("#chead").isVisible()); await wait(2500); })) {
    t = await words("the car's page"); await shot("3-car"); say("the nickname is on the car's page", t.includes(NICK), t.slice(0, 200));
    await act("the car's file opens", async () => { await p.click(".tabs [data-tab=file]"); await wait(1500); await open(); await wait(700); }); t = await words("the car's file"); await shot("4-file");
    const ins = he(plus(t0, 25)), values = await p.evaluate(() => [...document.querySelectorAll("#out input")].map((i) => i.value).join(" "));
    say("the service is in the file", /בלמים/.test(t) && /940/.test(t), t.slice(0, 400)); say("its note too", /רפידות קדמיות/.test(t + values), t.slice(0, 400)); say("the reading is in the file", /71,?200/.test(t), t.slice(0, 400));
    say("the policy and its date are in the file", /ביטוח/.test(t) && (t.includes(ins) || values.includes(plus(t0, 25))), `${values.slice(0, 100)} | ${t.slice(0, 300)}`);
    const pic = await p.evaluate(async () => { const b = document.querySelector("#docList button, #docList a, #docList img, [data-docopen]"); return b ? b.outerHTML.slice(0, 160) : ""; }); say("the papers are listed", !!pic, pic);
  }
  if (await act("the third car opens", async () => { await check(p, C); await p.click(".tabs [data-tab=buy]"); await wait(700); await open(); await wait(400); })) {
    await words("the purchase tab"); await shot("5-buy");
    t = await seen(p, "#out"); say("the purchase list keeps the step that was marked", await p.evaluate(() => [...document.querySelectorAll('#out [data-ck][aria-pressed="true"]')].some((b) => /בוצע/.test((b.getAttribute("aria-label") || "") + b.textContent))), "nothing is marked: " + t.slice(0, 160));
  }
  await act("the settings open", async () => { await nav(p, "search"); await wait(300); await nav(p, "search"); await vis(p, "#openSettings, #bnSet").click(); await wait(500); }); await words("the settings"); await shot("6-settings");
  const set = await p.evaluate(() => ({ dark: (document.querySelector('[data-theme-choice="dark"]') || { getAttribute: () => "?" }).getAttribute("aria-pressed"), kml: (document.querySelector('[data-unit="kml"]') || { getAttribute: () => "?" }).getAttribute("aria-pressed"), fuel: (document.getElementById("fuelPrice") || {}).value, stats: (([...document.querySelectorAll("label")].find((l) => l.textContent.includes("שיתוף נתוני שימוש אנונימיים")) || { querySelector: () => null }).querySelector("input") || {}).checked }));
  say("the settings are the person's own", set.dark === "true" && set.kml === "true" && set.fuel === "7.45" && set.stats === false, JSON.stringify(set)); await act("the settings close", async () => { await p.click("#closeSettings"); });
  await act("the alerts open", async () => { await nav(p, "alerts"); await wait(700); await open(); await wait(300); }); await words("the alerts"); await shot("7-alerts");
  const al = await p.evaluate(([a, b]) => ({ kind: (document.querySelector('#out [data-kind="settlement"]') || {}).checked, other: (document.querySelector('#out [data-kind="service"]') || {}).checked, a: (document.querySelector(`#out [data-bell="${a}"]`) || { getAttribute: () => "?" }).getAttribute("aria-checked"), b: (document.querySelector(`#out [data-bell="${b}"]`) || { getAttribute: () => "?" }).getAttribute("aria-checked") }), [A, B]);
  say("the alerts are as the person set them", al.kind === false && al.other === true && al.a === "true" && al.b === "false", JSON.stringify(al));
  return got;
}
module.exports = { A, B, C, NICK, registers, answer, fill, snap, compare, find, check, seen, until, wait, plus };
