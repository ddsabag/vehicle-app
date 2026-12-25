// luchit-api offline test (ops 7.11.2026): the mail-sending routes keep their limits. Mocked edge cache and Brevo; no network.
import fs from "node:fs";
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } else console.log("ok   " + m); };
const store = new Map();
globalThis.caches = { default: {
  match: async k => (store.has(k.url) ? new Response(store.get(k.url)) : undefined),
  put: async (k, r) => { store.set(k.url, await r.text()); } } };
let sent = [];
globalThis.fetch = async (u, o = {}) => { u = String(u);
  if (u.includes("api.brevo.com")) { sent.push([u.replace("https://api.brevo.com/v3", ""), JSON.parse(o.body || "{}")]); return new Response("{}", { status: 201 }); }
  return new Response("", { status: 204 }); };
const src = fs.readFileSync(new URL("./worker.js", import.meta.url), "utf8");
const W = (await import("data:text/javascript," + encodeURIComponent(src))).default;
const env = { BREVO_KEY: "k", BREVO_LIST_ID: "1", BREVO_B2B_LIST_ID: "2" };
const post = (path, body, ip = "1.1.1.1") => W.fetch(new Request("https://luchit.app" + path, { method: "POST",
  headers: { origin: "https://luchit.app", "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) }), env, {});
const sub = (email, ip) => post("/api/subscribe", { email, consent: true, website: "" }, ip);
const mails = () => sent.filter(s => s[0] === "/smtp/email").length;

// the confirmation mail in the Worker is email/confirm.html (email/build.py writes both): an edit of one alone fails here
{ const page = fs.readFileSync(new URL("../../email/confirm.html", import.meta.url), "utf8").replace('<meta name="robots" content="noindex">', "");
  const inWorker = JSON.parse(/^const CONFIRM_HTML = ("(?:[^"\\]|\\.)*");/m.exec(src)[1]);
  ok(inWorker === page && page.includes("mailto:support@luchit.app") && !page.includes("updates@"), "the confirmation mail is the one in email/confirm.html, with an address a person reads"); }
let r = await sub("a@example.com"); ok(r.status === 200 && mails() === 1, "a signup sends its confirmation mail");
{ const m = sent.find(s => s[0] === "/smtp/email"); ok(m && m[1].replyTo?.email === "support@luchit.app", "a reply to the confirmation mail reaches support@, not the sending address"); }
for (let i = 0; i < 2; i++) await sub("a@example.com", "2.2.2." + i);
r = await sub("a@example.com", "3.3.3.3"); ok(r.status === 200 && (await r.json()).ok === true && mails() === 3, "a fourth mail to the same address in a day: answered ok, nothing sent");
store.clear(); sent = [];
for (let i = 0; i < 5; i++) await sub(`u${i}@example.com`, "9.9.9.9");
r = await sub("u5@example.com", "9.9.9.9"); ok(r.status === 429 && mails() === 5, "a sixth signup from one IP in an hour: 429, no mail");
r = await sub("u6@example.com", "8.8.8.8"); ok(r.status === 200 && mails() === 6, "another IP still signs up");
store.clear(); sent = [];
for (let i = 0; i < 150; i++) await sub(`v${i}@example.com`, "10.0." + Math.floor(i / 5) + "." + (i % 5));
r = await sub("last@example.com", "11.11.11.11"); ok(r.status === 429 && mails() === 150, "150 confirmation mails a day in all, then 429");
store.clear(); sent = [];
const lead = ip => post("/api/waitlist", { name: "בדיקה", company: "עסק", type: "אחר", interest: "", email: "b@example.com", phone: "", notes: "", consent: true, website: "" }, ip);
r = await lead("7.6.6.6"); { const c = sent.find(x => x[0] === "/contacts"); ok(r.status === 200 && c && c[1].attributes.SOURCE === "business" && !("CONSENT_AT" in c[1].attributes), "a business lead is saved without a marketing consent stamp (the form's box covers contact only)"); }
store.clear(); sent = [];
for (let i = 0; i < 5; i++) await lead("7.7.7.7");
r = await lead("7.7.7.7"); ok(r.status === 429 && mails() === 5, "a sixth business lead from one IP in an hour: 429, no contact and no mail");
r = await post("/api/subscribe", { email: "x@example.com", consent: true, website: "filled" }); ok(r.status === 200 && mails() === 5, "the honeypot still answers ok and sends nothing");
store.clear(); sent = [];
{ let last; for (let i = 0; i < 41; i++) last = await lead(`20.0.${Math.floor(i / 5)}.${i % 5}`);
  ok(last.status === 429 && mails() === 40, "40 business leads a day in all (any IPs), then 429 with no contact and no mail"); }
store.clear(); sent = []; await sub("y@example.com", "5.5.5.5"); sent = [];
globalThis.caches = { default: { match: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); } } };
r = await sub("c@example.com", "6.6.6.6"); ok(r.status === 200 && mails() === 1, "a cache that cannot be read lets the signup through, as before");
r = await W.fetch(new Request("https://luchit.app/api/confirm?e=x&x=1&t=x"), env, {}); ok(r.status === 302 && /subscribed=expired/.test(r.headers.get("location")), "the confirm link check is unchanged");
// /api/health (24.12.2026): does Brevo take this Worker's key; one word, nothing of the account
{ let ans = {}, asked = []; const held = new Map(), keep = [globalThis.fetch, globalThis.caches];
  globalThis.caches = { default: { match: async k => (held.has(k.url) ? new Response(held.get(k.url)) : undefined), put: async (k, r) => { held.set(k.url, await r.text()); } } };
  globalThis.fetch = async (u, o = {}) => { const p = String(u).replace("https://api.brevo.com/v3", ""); asked.push([p, o.method || "GET", o.headers["api-key"]]); const a = ans[p] ?? 200; if (a === "down") throw new Error("down");
    return new Response(JSON.stringify(p === "/account" ? { email: "owner@example.com", relay: { enabled: ans.relay !== false } } : { id: 1 }), { status: a }); };
  const ask = async a => { ans = a; asked = []; const x = await W.fetch(new Request("https://luchit.app/api/health"), env, {}); return [x.status, await x.text()].join(" "); };
  ok(await ask({ "/account": "down" }) === '200 {"mail":"unreachable"}' && held.size === 0, "health: Brevo does not answer, and that is not held, so a second try asks again");
  ok(await ask({}) === '200 {"mail":"ok"}' && asked.map(x => x[0]).join() === "/account,/contacts/lists/1,/contacts/lists/2" && asked.every(x => x[1] === "GET" && x[2] === "k"), "health: the account and both lists are read, with the Worker's own key, and only read");
  ok(await ask({ "/account": 401 }) === '200 {"mail":"ok"}' && !asked.length, "health: a clear answer is held for 10 minutes, and Brevo is not asked again");
  const fresh = async a => { held.clear(); return ask(a); };
  ok(await fresh({ "/account": 401 }) === '200 {"mail":"refused"}' && await fresh({ "/contacts/lists/1": 403 }) === '200 {"mail":"refused"}', "health: a refused key");
  ok(await fresh({ "/contacts/lists/2": 404 }) === '200 {"mail":"list"}' && await fresh({ relay: false }) === '200 {"mail":"off"}' && await fresh({ "/contacts/lists/1": 502 }) === '200 {"mail":"unreachable"}', "health: a list that is gone, sending switched off at Brevo, an error of Brevo");
  globalThis.caches = { default: { match: async () => { throw new Error("down"); }, put: async () => { throw new Error("down"); } } };
  ok(await ask({}) === '200 {"mail":"ok"}', "health: a cache that does not work changes nothing");
  const x = await W.fetch(new Request("https://luchit.app/api/health", { method: "POST" }), env, {}); ok(x.status === 404, "health: read only");
  [globalThis.fetch, globalThis.caches] = keep; }
// /api/business-key (dealer beta, 20.11.2026): off unless flags.json says biz_signup, the key only by mail, valid and checkable offline
{ const crypto = await import("node:crypto"), { verify } = await import("./biz-keygen.mjs");
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
  const PUB = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  const benv = { ...env, BIZ_SIGNING_KEY: privateKey.export({ format: "der", type: "pkcs8" }).toString("base64") };
  const store2 = new Map(); globalThis.caches = { default: { match: async k => (store2.has(k.url) ? new Response(store2.get(k.url)) : undefined), put: async (k, r) => { store2.set(k.url, await r.text()); } } };
  let flag = false, mailOk = true, dupContact = false; sent = [];
  globalThis.fetch = async (u, o = {}) => { u = String(u);
    if (u.includes("raw.githubusercontent.com")) return flag === null ? new Response("", { status: 404 }) : new Response(JSON.stringify({ biz_signup: flag }));
    if (u.includes("api.brevo.com")) { sent.push([u.replace("https://api.brevo.com/v3", ""), JSON.parse(o.body || "{}"), o.method || "GET"]);
      if (dupContact && u.endsWith("/contacts")) return new Response(JSON.stringify({ code: "duplicate_parameter" }), { status: 400 });
      if (dupContact && /\/contacts\/[^/]+$/.test(u) && !o.method) return new Response(JSON.stringify({ attributes: { KEY_ID: "abcdefgh" } }), { status: 200 });
      return new Response("{}", { status: u.endsWith("/smtp/email") && !mailOk ? 500 : 201 }); }
    return new Response("", { status: 204 }); };
  const form = { name: "בדיקה", company: "עסק", type: "סוחר רכב", size: "1-5", email: "d@example.com", phone: "", notes: "<b>צי של 30</b>", consent: true, website: "" };
  const bk = (body, ip = "4.4.4.4") => W.fetch(new Request("https://luchit.app/api/business-key", { method: "POST",
    headers: { origin: "https://luchit.app", "content-type": "application/json", "cf-connecting-ip": ip }, body: JSON.stringify(body) }), benv, {});
  r = await bk(form); ok(r.status === 404 && sent.length === 0, "business-key: biz_signup false = 404, nothing sent");
  flag = null; r = await bk(form); ok(r.status === 404 && sent.length === 0, "business-key: flags unreadable = off");
  flag = true; r = await bk(form); const body = await r.json();
  const m = sent.find(x => x[0] === "/smtp/email"), key = m && (/LD1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/.exec(m[1].htmlContent) || [])[0];
  ok(r.status === 200 && body.ok === true && !JSON.stringify(body).includes("LD1") && m && m[1].to[0].email === "d@example.com", "business-key: on = the key goes by mail only");
  ok(!/\d{1,2}\.\d{1,2}\.20\d\d/.test(m[1].htmlContent) && m[1].htmlContent.includes("יישארו חינם עוד חודש") && m[1].htmlContent.includes("ולא נחייב אתכם"), "business-key: the key mail carries no date, the free month promise and no charge (D13, 29.11)");
  const v = key && await verify(key, PUB, Math.floor(Date.parse("2026-12-01") / 864e5));
  ok(v && v.ok && v.exp === 20999 && /^[a-z]{8}$/.test(v.id) && !/[ilo]/.test(v.id), "business-key: the key verifies offline, expires 30.6.2027 (a ceiling, not in the mail), id of 8 lower-case letters (the app's format, no i/l/o)");
  ok(!Buffer.from(key.split(".")[1], "base64").toString().includes("example"), "business-key: no address inside the key");
  const c = sent.find(x => x[0] === "/contacts"); ok(c && c[1].attributes.KEY_ID === v.id && c[1].updateEnabled === false && !c[1].listIds && !c[1].attributes.CONSENT_AT, "business-key: a contact with the key id, never overwritten, on no list and with no consent stamp");
  ok(!m[1].htmlContent.includes("confirm-b2b") && m[1].htmlContent.includes("לא נרשמתם? אפשר להתעלם"), "business-key: no opt-in asked = no updates link; the mail says what to do if you did not sign up");
  const own = sent.filter(x => x[0] === "/smtp/email").find(x => x[1].to[0].email !== "d@example.com");
  ok(c[1].attributes.NOTES === "<b>צי של 30</b>" && own && own[1].htmlContent.includes("&lt;b&gt;צי של 30") && !own[1].htmlContent.includes("LD1."), "business-key: notes saved in NOTES and in the owner's mail (escaped), the key not in that mail");
  { const M = await import("data:text/javascript," + encodeURIComponent(src)), ids = new Set(); let allOk = true;
    for (let i = 0; i < 300; i++) { const { id } = await M.dealerKey(benv.BIZ_SIGNING_KEY, 1); if (!/^[a-z]{8}$/.test(id) || /[ilo]/.test(id)) allOk = false; ids.add(id); }
    ok(allOk && ids.size === 300, "business-key: 300 ids, all lower-case letters and all different"); }
  sent = []; r = await bk({ ...form, email: "o@example.com", marketing: true }, "4.4.9.9");
  const om = sent.find(x => x[0] === "/smtp/email" && x[1].to[0].email === "o@example.com"), link = om && (/https:\/\/luchit\.app\/api\/confirm-b2b\?[^"]+/.exec(om[1].htmlContent) || [])[0];
  ok(r.status === 200 && link && !sent.some(x => x[0] === "/contacts" && x[1].listIds), "business-key: opt-in ticked = the key mail carries a signed updates link, still no list");
  const cb = u => W.fetch(new Request(u.replaceAll("&amp;", "&")), benv, {});
  sent = []; r = await cb(link); ok(r.headers.get("location").endsWith("updates=error") && sent.length === 0, "confirm-b2b: no separate updates list set = nothing stored (never the waitlist list)");
  benv.BREVO_B2B_UPDATES_LIST_ID = "3";
  sent = []; r = await cb(link);
  const lc = sent.find(x => x[0] === "/contacts");
  ok(r.status === 302 && r.headers.get("location").endsWith("/business/?updates=1") && lc && lc[1].listIds[0] === 3 && lc[1].attributes.CONSENT_AT && Object.keys(lc[1].attributes).length === 1, "confirm-b2b: the click puts the address on the separate updates list with CONSENT_AT only");
  sent = []; r = await cb(link.replace(/t=[^&]+/, "t=AAAA")); ok(r.headers.get("location").endsWith("updates=expired") && sent.length === 0, "confirm-b2b: a bad signature does nothing");
  const mag = new URL(link); const mlink = `https://luchit.app/api/confirm?e=${mag.searchParams.get("e")}&x=${mag.searchParams.get("x")}&t=${mag.searchParams.get("t")}`;
  sent = []; r = await cb(mlink); ok(r.headers.get("location").endsWith("subscribed=expired") && sent.length === 0, "confirm-b2b: its token does not open the magazine confirm");
  dupContact = true; sent = []; r = await bk({ ...form, email: "e@example.com" }, "4.4.8.8"); dupContact = false;
  { const put = sent.find(x => x[2] === "PUT"), km = sent.find(x => x[0] === "/smtp/email" && x[1].to[0].email === "e@example.com");
    const nid = km && JSON.parse(Buffer.from(/LD1\.([A-Za-z0-9_-]+)\./.exec(km[1].htmlContent)[1], "base64").toString()).id;
    ok(r.status === 200 && put && put[1].attributes.KEY_ID === "abcdefgh," + nid && Object.keys(put[1].attributes).length === 1, "business-key: an address already in Brevo keeps its details and gets the new key id appended to KEY_ID"); }
  ok((await verify(key, PUB, 21000)).why === "expired" && (await verify(key, PUB, 1, [v.id])).why === "revoked", "verify: expired and revoked");
  ok((await verify(key.slice(0, -3) + "AAA", PUB)).why === "signature" && (await verify("hello", PUB)).why === "format", "verify: wrong signature and malformed input");
  const other = crypto.generateKeyPairSync("ed25519").publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  ok((await verify(key, other)).why === "signature", "verify: a key signed by another private key fails");
  sent = []; r = await bk({ ...form, website: "x" }); ok(r.status === 200 && sent.length === 0, "business-key: honeypot answers ok, sends nothing");
  r = await bk({ ...form, size: "huge" }); ok(r.status === 400, "business-key: an unknown size is refused");
  mailOk = false; sent = []; r = await bk({ ...form, email: "f@example.com" }, "5.5.5.5"); ok(r.status === 502 && !sent.some(x => x[0] === "/contacts"), "business-key: a Brevo mail failure = 502 (the page says try again), no contact saved");
  mailOk = true; store2.clear(); sent = [];
  for (let i = 0; i < 3; i++) await bk(form, "6.6.0." + i);
  r = await bk(form, "6.6.1.1"); ok(r.status === 200 && sent.filter(x => x[0] === "/smtp/email" && x[1].to[0].email === "d@example.com").length === 3, "business-key: a fourth key to one address in a day: ok, nothing sent");
  store2.clear(); sent = [];
  for (let i = 0; i < 5; i++) await bk({ ...form, email: `k${i}@example.com` }, "7.7.0.1");
  r = await bk({ ...form, email: "k9@example.com" }, "7.7.0.1"); ok(r.status === 429, "business-key: a sixth from one IP in an hour: 429");
  const nb = { ...benv }; delete nb.BIZ_SIGNING_KEY; sent = [];
  r = await W.fetch(new Request("https://luchit.app/api/business-key", { method: "POST", headers: { origin: "https://luchit.app", "content-type": "application/json", "cf-connecting-ip": "8.1.1.1" }, body: JSON.stringify(form) }), nb, {});
  ok(r.status === 502 && sent.length === 0, "business-key: no signing key pasted yet = 502, nothing sent"); }
// audit 22.11.2026: a repeated business form is not a second lead; /api/e drops a plate in any digit script
{ const ga = [], store3 = new Map(); let dup = false;
  globalThis.caches = { default: { match: async k => (store3.has(k.url) ? new Response(store3.get(k.url)) : undefined), put: async (k, r) => { store3.set(k.url, await r.text()); } } };
  globalThis.fetch = async (u, o = {}) => { u = String(u);
    if (u.includes("google-analytics.com")) { ga.push(JSON.parse(o.body)); return new Response(null, { status: 204 }); }
    if (u.endsWith("/contacts") && dup) return new Response(JSON.stringify({ code: "duplicate_parameter" }), { status: 400 });
    return new Response("{}", { status: 201 }); };
  const genv = { ...env, GA_MEASUREMENT_ID: "G-X", GA_API_SECRET: "s" };
  const lead2 = ip => W.fetch(new Request("https://luchit.app/api/waitlist", { method: "POST", headers: { origin: "https://luchit.app", "content-type": "application/json", "cf-connecting-ip": ip },
    body: JSON.stringify({ name: "בדיקה", company: "עסק", type: "אחר", interest: "", email: "g@example.com", phone: "", notes: "", consent: true, website: "" }) }), genv, {});
  r = await lead2("9.9.9.1"); ok(r.status === 200 && ga.filter(e => e.events[0].name === "b2b_lead_submit").length === 1, "a new business lead: one b2b_lead_submit");
  dup = true; r = await lead2("9.9.9.2"); ok(r.status === 200 && ga.filter(e => e.events[0].name === "b2b_lead_submit").length === 1, "the same address again: saved to the list, no second b2b_lead_submit");
  const ev = p => W.fetch(new Request("https://luchit.app/api/e", { method: "POST", headers: { origin: "https://luchit.app", "sec-fetch-site": "same-origin", "content-type": "application/json", "user-agent": "Mozilla/5.0" },
    body: JSON.stringify({ n: "tab_view", p }) }), genv, {});
  ga.length = 0; await ev({ a: "７６５４３２１", b: "٧٦٥٤٣٢١", c: "७६५४३२१", d: "buy", e: "76-543-21", f: "1.39" });
  const pp = ga[0] && ga[0].events[0].params;
  ok(pp && !("a" in pp) && !("b" in pp) && !("c" in pp) && !("e" in pp) && pp.d === "buy" && pp.f === "1.39", "/api/e: a plate in full-width, Arabic-Indic or Devanagari digits is dropped, short text kept");
  // 24.12.2026: link readers are not visits, a campaign visit's car check keeps every parameter, and the page that never started says so
  const hit = (n, p, ua = "Mozilla/5.0", asn, country = "IL") => { const q = new Request("https://luchit.app/api/e", { method: "POST", headers: { origin: "https://luchit.app", "sec-fetch-site": "same-origin", "content-type": "text/plain", "user-agent": ua }, body: JSON.stringify({ n, p }) });
    if (asn) Object.defineProperty(q, "cf", { value: { asn, country } }); ga.length = 0; return W.fetch(q, genv, {}).then(() => ga[0] && ga[0].events[0]); };
  const FB = "Mozilla/5.0 (Linux; Android 14; SM-S911B; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/490.0.0.51.108;IABMV/1;]";
  const PC = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  ok(!(await hit("web_visit", { src: "facebook" }, "facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)")) && !(await hit("web_visit", {}, "meta-externalfetcher/1.1")) && !(await hit("web_visit", {}, "facebookcatalog/1.0")), "/api/e: Meta's link readers are not visits");
  ok(!(await hit("web_visit", {}, PC, 32934)), "/api/e: a reader with an ordinary browser's name on Meta's servers is not a visit");
  ok(!(await hit("web_visit", { src: "facebook" }, PC, 7018, "US")) && !(await hit("car_lookup", { src: "instagram" }, FB, 5410, "IE")), "/api/e: a visit by a Facebook or Instagram link from abroad is a reader, not a person");
  ok((await hit("web_visit", { src: "google" }, PC, 7018, "US")) && (await hit("web_visit", { src: "share" }, PC, 3320, "DE")) && (await hit("web_visit", { src: "facebook" }, FB, 12975, "PS")) && (await hit("web_visit", { src: "facebook" }, FB, 1, "XX")) && (await hit("web_visit", { src: "facebook" }, FB, 1, "T1")), "/api/e: other visits from abroad count, and so does Facebook from here or from a place that is not known");
  ok((await hit("web_visit", { src: "facebook" }, FB, 1680)) && (await hit("web_visit", {}, PC, 12400)) && (await hit("web_visit", {}, "Mozilla/5.0 (Linux; Android 13; CUBOT P80) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36", 8551)), "/api/e: Facebook's own browser on a phone, a desktop browser and a CUBOT phone are visits");
  const page = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8").match(/const BOT_UA = \/(.+)\/i;/), words = page ? page[1].split("|").map(x => x.replace(/^\(\?:\^$/, "")).filter(Boolean) : [];
  const mine = src.match(/const NOT_PEOPLE_UA = \/(.+)\/i;/)[1].split("|");
  ok(words.length > 9 && words.every(w => mine.includes(w)), "every automated browser the page refuses (BOT_UA in index.html) is refused here too");
  const full = { make: "kia", model: "sportage", fuel: "petrol", ms: 900, where: "search", own: 1, again: 0, up: "none", hedge: "x", src: "facebook", camp: "fbg_rc_kona" }, e12 = await hit("car_lookup", full);
  ok(e12 && Object.keys(full).every(k => k in e12.params), "/api/e: a car check of a campaign visit keeps all eleven parameters");
  const many = await hit("tab_view", Object.fromEntries([..."abcdefghijklmnop"].map(k => [k, "v"])));
  ok(many && Object.keys(many.params).length === 14, "/api/e: no more than twelve parameters of the page pass (and the two the Worker adds)");
  // the kind of phone comes from the browser's name, which itself goes nowhere
  const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1", MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15";
  const os = async (...a) => { const e = await hit(...a); return e && e.params.os; };
  ok((await os("web_visit", {}, FB)) === "android" && (await os("car_lookup", full, IPHONE)) === "ios" && (await os("web_visit", {}, PC)) === "other" && (await os("home_open", { os: "ios" }, MAC)) === "ios" && (await os("home_open", { os: "other" }, FB)) === "android", "/api/e: every site event carries the kind of phone, android, ios or other");
  const pt = await hit("plate_try", { kind: "length", src: "google" }, IPHONE);
  ok(pt && pt.name === "plate_try" && pt.params.kind === "length" && !/iphone|safari|mozilla/i.test(JSON.stringify(ga)), "/api/e: plate_try passes, and the browser's name is not passed on");
  const dead = await hit("js_error", { kind: "dead", line: 0, efile: "own", uacl: "sf15" });
  ok(dead && dead.name === "js_error" && dead.params.kind === "dead" && dead.params.line === 0 && dead.params.efile === "own" && dead.params.uacl === "sf15", "/api/e: js_error of a page whose main script never ran (kind dead) passes whole"); }
// /business/: every option of the form's two lists is one this Worker takes; a word it does not know is refused (400), and the lead is lost
{ const html = fs.readFileSync(new URL("../../business/index.html", import.meta.url), "utf8"), list = k => JSON.parse(src.match(new RegExp(`const ${k} = (\\[[^\\]]*\\])`))[1]);
  for (const [name, k] of [["type", "BIZ_TYPES"], ["interest", "BIZ_INTERESTS"]]) {
    const sel = (html.match(new RegExp(`<select name="${name}"[\\s\\S]*?</select>`)) || [""])[0], opts = [...sel.matchAll(/<option(?: value="([^"]*)")?>([^<]*)</g)].map(m => m[1] ?? m[2]).filter(o => o && o !== "בחרו"), odd = opts.filter(o => !list(k).includes(o));
    ok(opts.length > 3 && !odd.length, `/business/: every ${name} the form offers is one the server takes${odd.length ? ": " + odd.join(", ") : ""}`); } }
console.log(bad ? `api test: ${bad} of ${n} checks FAILED` : `api test ok (${n} checks)`); process.exit(bad ? 1 : 0);
