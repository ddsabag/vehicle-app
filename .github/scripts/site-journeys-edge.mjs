// The third part of site-journeys.mjs (audit 24.12.2026): what people do that a scripted walk does not. A number pasted from a message, a browser
// that keeps nothing (blocked cookies), a phone on its side, and the same words in three engines. Same rules as the other two parts.
export default H => {
  const { open, need, say, state, settled, homeUp, small, want, pool, flows, sleep, SITE, DEV, DEMO, NONE, MOCK_ALL, HERE, LOCAL, LDIR, serve, shot, clean } = H;
  const one = (s, n = 160) => String(s || "").replace(/\s+/g, " ").trim().slice(0, n);
  const swFor = id => DEV[id].eng === "chromium" ? undefined : false;
  const N8 = "999-99-999", vis8 = s => s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "<mark>").replace(/\n/g, "<line>");
  const FORMS = [["the number alone", N8], ["a space before it", " " + N8], ["an invisible direction mark before it", "\u200e" + N8], ["marks on both sides", "\u202a" + N8 + "\u202c"], ["digits only, a space before", " " + N8.replace(/-/g, "")], ["words before it", "מספר רישוי: " + N8], ["a line end after it", N8 + "\n"]];

  // ---- a number copied elsewhere and pasted into each plate field of the site
  async function paste(id) {
    const d = DEV[id], k = await open(id, { gov: "mock", sw: swFor(id) }), p = k.page, asked = [];
    k.ctx.on("request", r => { if (/data\.gov\.il/.test(r.url())) for (const m of decodeURIComponent(r.url()).matchAll(/9{6,8}/g)) asked.push(m[0].length); });
    const copy = t => p.evaluate(t => { const a = document.createElement("textarea"); a.value = t; a.style.cssText = "position:fixed;top:0;left:0;opacity:.01"; document.body.appendChild(a); a.focus(); a.select(); const ok = document.execCommand("copy"); a.remove(); return ok; }, t);
    const into = async (sel, t) => { const ok = await copy(t); await p.fill(sel, ""); await p.focus(sel); await p.keyboard.press("ControlOrMeta+V"); await sleep(200); let v = await p.inputValue(sel), how = "pasted"; if (!v) { await p.focus(sel); await p.evaluate(t => document.execCommand("insertText", false, t), t.replace(/\n/g, "")); await sleep(120); v = await p.inputValue(sel); how = ok ? "typed in (no clipboard here)" : "typed in (copy refused)"; } return { v, how }; };
    const field = d.w >= 1000 ? "#bnPlate" : "#plate";
    await k.step("home", async () => { await k.go(d.q || ""); await homeUp(p); await sleep(400); });
    for (const [name, t] of FORMS) await k.step(`paste: ${name}`, async () => {
      if (!(await k.has(field))) { await k.go(""); await homeUp(p); await sleep(300); }
      asked.length = 0; const r = await into(field, t), n = r.v.replace(/\D/g, "").length; let went = "";
      if (n >= 5) { await p.focus(field); await p.keyboard.press("Enter"); await sleep(1500); went = `, asked the ministry for ${asked.length ? [...new Set(asked)].join(" and ") + " digits" : "nothing"}`; await k.go(""); await homeUp(p); }
      need(n === 8, `${r.how}: the field holds «${vis8(r.v)}», ${n} of the 8 digits${went}`); return `${r.how}: 8 digits${went}`;
    });
    for (const [name, t] of FORMS) await k.step(`a static page's form: ${name}`, async () => {
      await k.go("check/"); const r = await into("#pl", t), n = r.v.replace(/\D/g, "").length, ok = await p.evaluate(() => document.getElementById("pl").checkValidity()), msg = await p.evaluate(() => document.getElementById("pl").validationMessage);
      need(n === 8 && ok, `${r.how}: the field holds «${vis8(r.v)}», ${n} of the 8 digits; the form ${ok ? "goes" : "refuses: " + msg}`); return `${r.how}: 8 digits, the form goes`;
    });
    // the site's own paste button, with a number in the clipboard: as the browser allows, then with reading refused
    for (const how of d.eng === "chromium" && !d.iab ? ["allowed", "refused"] : ["as it is"]) await k.step(`the paste button, clipboard reading ${how}`, async () => {
      if (how === "allowed") await k.ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(p.url()).origin }); if (how === "refused") await k.ctx.clearPermissions();
      await k.go(d.q || ""); await homeUp(p); await copy(" " + N8); await p.evaluate(() => { const e = document.getElementById("plate"); e.value = ""; e.blur(); }); await sleep(700);
      need(await k.has("#pastePlate"), "no paste button on this screen"); const why = await p.evaluate(async () => { try { const s = await navigator.permissions.query({ name: "clipboard-read" }); return s.state; } catch (e) { return "no such permission"; } });
      await k.tap("#pastePlate"); await sleep(1200); const r = await p.evaluate(() => ({ v: document.getElementById("plate").value, m: document.getElementById("inMsg").textContent }));
      const n = r.v.replace(/\D/g, "").length; need(n === 8, `permission ${why}; the field stays with ${n} digits, the page says «${one(r.m)}»`); return `permission ${why}; 8 digits`;
    });
    say(`==== paste ${id} (${d.eng}): ${k.steps - k.fails}/${k.steps}`); await k.end();
  }

  // ---- a browser that keeps nothing: Safari's and Chrome's "block all cookies" make every touch of the storage throw
  async function nostore(id) {
    const d = DEV[id], k = await open(id, { gov: "mock", sw: false }), p = k.page;
    await k.ctx.addInitScript(() => { const no = { configurable: true, get() { throw new DOMException("The operation is insecure.", "SecurityError"); } }; for (const s of ["localStorage", "sessionStorage"]) try { Object.defineProperty(window, s, no); } catch {} try { Object.defineProperty(window, "indexedDB", { configurable: true, value: undefined }); } catch {} try { Object.defineProperty(Navigator.prototype, "webdriver", { configurable: true, get: () => true }); } catch {} });
    await k.step("nothing is kept: home", async () => { await k.go(d.q || ""); await homeUp(p); const t = await p.evaluate(() => { try { return String(localStorage.length); } catch (e) { return e.name; } }); need(/Security/.test(t), `the storage still answers: ${t}`); return `storage: ${t}`; });
    await k.step("nothing is kept: the sample car and its tabs", async () => { await H.type(k, DEMO); await settled(p); const s = await state(p); need(s.plate === DEMO, `no car: ${s.msg || s.screen}`); for (const t of s.tabs) { await k.tap(`#out .tabs [data-tab=${t}]`); await sleep(200); } return `${s.tabs.length} tabs, ${s.cards} cards`; });
    await k.step("nothing is kept: saving a car", async () => { await k.go(`?plate=${NONE}`); await settled(p); await k.clear(); await k.tap("#chead [data-act=save], #out [data-act=save]"); await sleep(900); const g = await k.did(); const s = await p.evaluate(() => (document.querySelector("#chead [data-act=save]") || {}).ariaPressed || ""); return `said ${g.toasts.map(t => `«${t.t}»`).join(" → ") || "nothing"}${s ? `, the star is ${s}` : ""}`; });
    await k.step("nothing is kept: the cars page", async () => { await k.tap("#bnav [data-nav=cars]"); await sleep(600); const t = one(await p.evaluate(() => document.getElementById("out").innerText), 140); need(t.length > 10, "an empty page"); return t; });
    await k.step("nothing is kept: model search", async () => { await k.go(""); await homeUp(p); await k.tap("#out [data-act=compareHome]"); await p.fill("#mq", "טויוטה קורולה"); await p.waitForFunction(() => document.querySelector("#mres [data-mg]"), null, { timeout: 25000 }); return `${await p.locator("#mres [data-mg]").count()} models`; });
    await k.step("nothing is kept: a static page to the car", async () => { await k.go("check/"); await p.fill("#pl", DEMO); await k.tap("form.pcheck button[type=submit]"); await p.waitForURL(u => u.pathname === "/", { timeout: 20000 }); await settled(p); need((await state(p)).plate === DEMO, "no car"); });
    say(`==== nostore ${id} (${d.eng}): ${k.steps - k.fails}/${k.steps}`); await k.end();
  }

  // ---- a phone on its side: how much of the height the fixed bars leave, and whether the sheets can be closed
  Object.assign(DEV, { iphoneL: { ...DEV.iphone, w: 844, h: 340, sh: undefined }, a360L: { ...DEV.a360, w: 800, h: 300 }, ffAL: { ...DEV.ffA, w: 800, h: 330 } });
  async function land(id) {
    const d = DEV[id], k = await open(id, { gov: "mock", sw: swFor(id) }), p = k.page;
    const room = () => p.evaluate(() => { const H = innerHeight; let top = 0, bot = H; for (const e of document.querySelectorAll("body *")) { const c = getComputedStyle(e); if (c.position !== "fixed" && c.position !== "sticky" || c.visibility === "hidden" || c.display === "none" || +c.opacity === 0) continue; const r = e.getBoundingClientRect(); if (r.width < innerWidth * .6 || r.height < 8 || r.height > H * .7) continue; if (r.top <= 2 && r.bottom > top && r.bottom < H * .8) top = r.bottom; else if (r.bottom >= H - 2 && r.top < bot && r.top > H * .2) bot = r.top; } return { top: Math.round(top), bottom: Math.round(H - bot), left: Math.round(100 * (bot - top) / H) }; });
    const see = async name => { const m = await flows.measure(p), r = await room(); await shot(p, `land-${name}-${id}`); need(!small(m), small(m)); return `bars ${r.top} px above and ${r.bottom} px below, ${r.left}% of the height is the page`; };
    await k.step("on its side: home", async () => { await k.go(""); await homeUp(p); await sleep(400); return see("home"); });
    await k.step("on its side: the sample car", async () => { await k.go(`?plate=${DEMO}`); await settled(p); await p.evaluate(() => scrollTo(0, 500)); await sleep(400); return see("car"); });
    await k.step("on its side: the model search and its close button", async () => { await k.go(""); await homeUp(p); await k.tap("#out [data-act=compareHome]"); await sleep(500); await p.fill("#mq", "טויוטה קורולה"); await p.waitForFunction(() => document.querySelector("#mres [data-mg]"), null, { timeout: 25000 }); await sleep(300); await shot(p, `land-search-${id}`); const r = await p.evaluate(() => { const s = document.querySelector("#compareSheet .sheet-in"), b = s.getBoundingClientRect(), x = [...s.querySelectorAll("button")].find(e => /סגירה|סגור|close/i.test(e.getAttribute("aria-label") || e.textContent)), c = x && x.getBoundingClientRect(), l = document.querySelector("#mres").getBoundingClientRect(); return { top: Math.round(b.top), h: Math.round(b.height), H: innerHeight, close: c ? `${Math.round(c.left)},${Math.round(c.top)} ${Math.round(c.width)}x${Math.round(c.height)}` : "none", seen: !!c && c.top >= 0 && c.bottom <= innerHeight, list: Math.round(Math.min(innerHeight, l.bottom) - l.top) }; }); need(r.seen, `the close button is off the screen (${r.close}, screen ${r.H})`); return `sheet from ${r.top}, ${r.h} of ${r.H} px; close at ${r.close}; ${r.list} px of the results show`; });
    await k.step("on its side: settings", async () => { await k.go(""); await homeUp(p); await k.tap("#openSettings, #bnSet"); await sleep(500); await shot(p, `land-settings-${id}`); const seen = await p.evaluate(() => { const c = document.getElementById("closeSettings").getBoundingClientRect(); return c.height > 0 && c.top >= 0 && c.bottom <= innerHeight; }); await k.tap("#closeSettings"); return seen ? "its close button is on the screen" : "its close button had to be scrolled to"; });
    say(`==== land ${id} (${d.eng}): ${k.steps - k.fails}/${k.steps}`); await k.end();
  }

  // ---- the same screens in the same size and with the same user agent in three engines: every difference in the words is the engine's (dates, numbers, sorting)
  const T3 = { mobile: true, touch: true, share: "files", w: 390, h: 844, dpr: 2, ua: "android" };
  Object.assign(DEV, { tC: { ...T3, eng: "chromium" }, tW: { ...T3, eng: "webkit" }, tF: { ...T3, eng: "firefox" } });
  const SAVED = JSON.stringify([{ plate: NONE, title: "מרצדס בנץ GLE 450", sub: "2023", nick: "", at: 2, reg: "active", tokef: "2027-12-12", mivchan: "2026-12-01", recalls: 0, checked: 1, owners: 2, active: true, events: [], alerts: true }]);
  const SAID = {};
  async function words(id) {
    const k = await open(id, { gov: "mock", sw: false, keep: { savedVehicles: SAVED } }), p = k.page, by = SAID[id] = {};
    const read = async name => { by[name] = await p.evaluate(() => { const s = [...document.querySelectorAll(".sheet:not([hidden])")].filter(e => e.getBoundingClientRect().height)[0] || document.querySelector("main") || document.body; const vals = [...s.querySelectorAll("input,select,textarea")].map(e => e.placeholder || e.value).filter(Boolean); return (s.innerText + "\n" + vals.join("\n")).split("\n").map(x => x.replace(/[\s\u200e\u200f\u2066-\u2069\u202a-\u202e\ufeff]+/g, " ").trim()).filter(Boolean); }); };
    const go = async (name, fn) => { try { await fn(); await sleep(350); await read(name); } catch (e) { say(`     ${id} ${name} not reached: ${one(e.message, 110)}`); } };
    await go("home", async () => { await k.go(""); await homeUp(p); await sleep(700); });
    await k.go(`?plate=${DEMO}`); await settled(p);
    for (const t of (await state(p)).tabs) await go(`car ${t}`, async () => { await k.tap(`#out .tabs [data-tab=${t}]`); await sleep(250); for (const h of await p.locator("#tabpanel [data-fold][aria-expanded=false]").all()) await h.evaluate(e => e.click()).catch(() => {}); });
    await go("a made-up car", async () => { await k.go(`?plate=${NONE}`); await settled(p); });
    await go("cars", async () => { await k.go(""); await homeUp(p); await k.tap("#bnav [data-nav=cars]"); });
    await go("alerts", async () => k.tap("#bnav [data-nav=alerts]"));
    await go("model search", async () => { await k.go(""); await homeUp(p); await k.tap("#out [data-act=compareHome]"); await p.fill("#mq", "טויוטה קורולה"); await p.waitForFunction(() => document.querySelector("#mres [data-mg]"), null, { timeout: 25000 }); await sleep(600); });
    await go("market", async () => { await k.go(""); await homeUp(p); await k.tap("#out [data-act=market]"); await p.waitForFunction(() => !/טוען נתוני שוק/.test(document.getElementById("out").textContent), null, { timeout: 25000 }); });
    for (const u of ["check/value/", "magazine/", "model/", "business/"]) await go(u, async () => { const r = await k.go(u).catch(() => null); if (!r || r.status() !== 200) throw new Error(`HTTP ${r && r.status()}`); });
    await k.end();
  }
  function differ() {
    let n = 0; const C = SAID.tC || {};
    for (const id of ["tW", "tF"]) for (const [name, L] of Object.entries(SAID[id] || {})) { const base = C[name]; if (!base) continue; const a = L.filter(x => !base.includes(x)), b = base.filter(x => !L.includes(x)); if (!a.length && !b.length) continue; n++; say(`TEXT ${name} · ${DEV[id].eng} against chromium: ${a.length} and ${b.length} lines differ`); a.slice(0, 5).forEach((x, i) => say(`     ${DEV[id].eng}: ${one(x, 170)}`)); b.slice(0, 5).forEach(x => say(`     chromium: ${one(x, 170)}`)); }
    say(`words: ${Object.keys(C).length} screens in ${Object.keys(SAID).length} engines, ${n} with a difference`);
  }

  // ---- finding 4: the calendar reminder in each browser. On which screens the button stands, and where a tap goes
  async function cal(id) {
    const d = DEV[id], k = await open(id, { gov: "mock", sw: swFor(id), keep: { savedVehicles: SAVED } }), p = k.page;
    const went = async () => { await sleep(900); const g = await k.did(), t = g.toasts.map(x => `«${x.t}»`).join(" then "); return (g.open.length ? new URL(g.open[0].url).host : (await p.evaluate(() => window.__ics || "")) || "nothing") + (g.clip.length ? `, copied ${g.clip[0].text.replace(SITE, "/")}` : "") + (t ? `, says ${t}` : ""); };
    await p.addInitScript(() => { const c = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (/^blob:/.test(this.href) && !this.download) { window.__ics = "a calendar file for the phone's own calendar"; return; } return c.apply(this, arguments); }; });
    await k.step("the shared report's bar", async () => { await k.go(`?plate=${NONE}&s=wa`); await settled(p); return `buttons: ${(await p.locator(".sharebar .sb-btns button").allInnerTexts()).join(" | ") || "none beside the form"}`; });
    await k.step("the car page", async () => { await k.go(`?plate=${NONE}`); await settled(p); if (!(await k.has("#out [data-act=calendar]"))) return "no calendar button"; await k.clear(); await k.tap("#out [data-act=calendar]"); return `the button «${one(await k.loc("#out [data-act=calendar]").innerText())}» opens ${await went()}`; });
    await k.step("the alerts page", async () => { await k.go(""); await homeUp(p); await k.tap("#bnav [data-nav=alerts]"); await sleep(500); if (!(await k.has("#out [data-calsaved]"))) return "no calendar button"; await k.clear(); await p.evaluate(() => { window.__ics = ""; }); await k.tap("#out [data-calsaved]"); const w = await went(); return `the button opens ${w}; the row then says «${one(await p.evaluate(() => (document.querySelector("#out [data-calsaved]").closest(".arow").querySelector("small") || {}).textContent))}»`; });
    say(`==== cal ${id} (${d.eng}): ${k.steps - k.fails}/${k.steps}`); await k.end();
  }

  // ---- the sheets that are 90vh high, on small iPhones. In Safari vh is counted from the tallest page (its bars away), a fixed box from what shows now:
  // w, what shows with the bars, the most vh can be there (the screen without the status bar)
  const PHONES = { se1: [320, 454, 548], se3: [375, 553, 647], mini: [375, 629, 762], i14: [390, 664, 797] };
  async function sheets(name) {
    const [w, h, tall] = PHONES[name], id = `sheet-${name}`; DEV[id] = { ...DEV.iphone, w, h, sh: undefined, ...(HERE ? { eng: "chromium" } : {}) };
    const k = await open(id, { gov: "mock", sw: false }), p = k.page;
    const grow = () => p.addStyleTag({ content: `.sheet:not(.full) .sheet-in{max-height:${(tall * .9).toFixed(1)}px!important}` });
    const at = sel => p.evaluate(sel => { const s = document.querySelector(sel), i = s.querySelector(".sheet-in").getBoundingClientRect(), x = s.querySelector(".sheet-head button").getBoundingClientRect(), t = s.querySelector(".sheet-head h2").getBoundingClientRect(); return { top: Math.round(i.top), h: Math.round(i.height), x: [Math.round(x.top), Math.round(x.bottom)], t: [Math.round(t.top), Math.round(t.bottom)], full: Math.round(s.querySelector(".sheet-in").scrollHeight) }; }, sel);
    const tell = r => `the sheet starts at ${r.top} px of ${h} (${r.h} high, content ${r.full}); its title ${r.t.join(" to ")}, its close button ${r.x.join(" to ")}`;
    await k.step(`settings, ${w} px wide, ${h} px show, vh counted on ${tall}`, async () => { await k.go(""); await homeUp(p); await grow(); await k.tap("#openSettings, #bnSet"); await sleep(500); const r = await at("#settings"); await shot(p, `sheet-settings-${name}`); await p.touchscreen.tap(w - (w - 38), Math.max(3, r.x[1] - 12)).catch(() => {}); await sleep(300); const shut = await p.evaluate(() => document.getElementById("settings").hidden); need(r.t[0] >= 0, `the title is cut: ${tell(r)}`); need(shut, `a tap on what shows of the close button does not close: ${tell(r)}`); return `${tell(r)}; a tap closes it`; });
    await k.step("the home-screen sheet", async () => { await k.go(""); await homeUp(p); await grow(); await p.evaluate(() => { document.getElementById("homeSheet").hidden = false; }); await sleep(300); const r = await at("#homeSheet"); await shot(p, `sheet-home-${name}`); need(r.t[0] >= 0, `the title is cut: ${tell(r)}`); return tell(r); });
    say(`==== sheets ${name}: ${k.steps - k.fails}/${k.steps}`); await k.end();
  }

  // ---- a script that arrives 6 seconds late, from a server that is really slow (no route in the way), and no network at all: the server is gone
  async function late(id) {
    const d = DEV[id], srv = await H.serve(H.LDIR, 0, { hold: u => /^\/app\.[0-9a-f]+\.js$/.test(u) ? 6000 : 0 }), k = await open(id, { gov: "mock", sw: false }), p = k.page;
    for (const how of ["the button", "the keyboard"]) await k.step(`a search typed before the script arrives, by ${how}`, async () => {
      const t0 = Date.now(); await p.goto(srv.url, { waitUntil: "commit" }); await p.waitForSelector("#plate"); await p.focus("#plate"); await p.keyboard.type(DEMO, { delay: 30 }); const ready = await p.evaluate(() => typeof APP_VERSION === "string").catch(() => null);
      if (how === "the button") { const b = p.locator("#go"); if (d.touch) await b.tap(); else await b.click(); } else await p.keyboard.press("Enter");
      try { await settled(p, 25000); } catch { const s = await p.evaluate(() => ({ u: location.search ? "?plate=" : "/", r: document.readyState, app: typeof APP_VERSION, out: document.getElementById("out").innerText.length, v: document.getElementById("plate").value.length })).catch(e => ({ e: one(e.message, 80) })); need(false, `no car after ${Math.round((Date.now() - t0) / 1000)} s: ${JSON.stringify(s)}`); }
      const s = await state(p); need(s.plate === DEMO, `no car: ${s.screen} ${s.msg}`); return `the script was there before the tap: ${ready}; the car shows after ${((Date.now() - t0) / 1000).toFixed(1)} s`;
    }, { ms: 60000 });
    await k.end(); await srv.stop();
  }
  async function offline(id) {
    const srv = await H.serve(H.LDIR), k = await open(id, { gov: "none" }), p = k.page; let gone = false;
    await k.step("the first visit keeps the page", async () => { await p.goto(srv.url, { waitUntil: "load" }); await homeUp(p); const r = await p.evaluate(async () => { if (!navigator.serviceWorker) return "no service workers here"; const g = await Promise.race([navigator.serviceWorker.ready, new Promise(x => setTimeout(() => x(null), 15000))]); if (!g) return "no worker after 15 s"; for (let i = 0; i < 40 && !navigator.serviceWorker.controller; i++) await new Promise(x => setTimeout(x, 250)); return navigator.serviceWorker.controller ? "in charge" : "ready, not in charge"; }); need(r === "in charge", r); await sleep(1500); return `the worker is ${r}`; });
    await srv.stop(); gone = true;
    for (const how of ["reload", "a new opening"]) await k.step(`no network: ${how}`, async () => { try { if (how === "reload") await p.reload({ waitUntil: "load", timeout: 20000 }); else await p.goto(srv.url, { waitUntil: "load", timeout: 20000 }); } catch (e) { k.ev.splice(0, k.ev.length); need(false, one(e.message, 150)); } await homeUp(p, 10000); await H.type(k, DEMO); await settled(p, 20000); const ok = (await state(p)).plate === DEMO; k.ev.splice(0, k.ev.length); need(ok, "the page opens, the sample car does not"); return "the page opens from the kept copy, and the sample car with it"; });
    say(`==== offline ${id} (${DEV[id].eng}): ${k.steps - k.fails}/${k.steps}${gone ? "" : " (server still up)"}`); await k.end();
  }

  return {
    async cal() { await pool(3, (HERE ? want("a360", "fbA", "igA") : want("fbA", "fbI", "igA", "igI", "iphone", "a360", "d1280")).map(i => () => cal(i))); },
    async sheets() { for (const n of Object.keys(PHONES)) await sheets(n); },
    async late() { await pool(3, (HERE ? want("a360") : want("iphone", "a360", "ffA")).map(i => () => late(i))); },
    async offline() { await pool(3, (HERE ? want("a360") : want("iphone", "a360", "ffA")).map(i => () => offline(i))); },
    async paste() { await pool(3, (HERE ? want("a360", "fbA", "d1280") : want("iphone", "a360", "ffA", "fbA", "fbI", "d1280", "mac")).map(i => () => paste(i))); },
    async nostore() { await pool(3, (HERE ? want("a360") : want("iphone", "a360", "ffA")).map(i => () => nostore(i))); },
    async land() { await pool(3, (HERE ? ["a360L"] : ["iphoneL", "a360L", "ffAL"]).map(i => () => land(i))); },
    async words() { await pool(3, (HERE ? ["tC"] : ["tC", "tW", "tF"]).map(i => () => words(i))); differ(); },
  };
};
