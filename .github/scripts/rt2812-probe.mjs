// probe-perf branch, not for main. 28.12.2026, measurement thread (proof round, item 3): how late do the phones' reports reach Google, and what does it do to
// «today» on /live. Reads the live tally the Worker keeps by the minute (KV lv:rt:<day>), and the same days as Google Analytics has them now. Read only,
// nothing asks luchit.app. Encrypted with .github/seo-data.pub.pem; the log has no numbers of the business.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env, rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
const cf = p => fetch("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
const ids = (await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || [], id = ids.find(x => x.title === "luchit-alerts")?.id || "";
const kv = async k => { const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); return r.status === 200 ? r.json() : { status: r.status }; };
// Google: a service account's token, then the Data API and the realtime one
const sa = JSON.parse(E.GA_SERVICE_ACCOUNT_JSON), b64 = x => Buffer.from(x).toString("base64url"), now = Math.floor(Date.now() / 1e3);
const claim = b64(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/analytics.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3000 }));
const jwt = claim + "." + crypto.sign("RSA-SHA256", Buffer.from(claim), sa.private_key).toString("base64url");
const tok = (await (await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: jwt }) })).json()).access_token;
const ga = async (m, body) => { const r = await fetch("https://analyticsdata.googleapis.com/v1beta/properties/557990379:" + m, { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify(body) }), j = await r.json(); if (!r.ok) throw new Error(m + " " + r.status); return (j.rows || []).map(x => [...x.dimensionValues.map(v => v.value), ...x.metricValues.map(v => Number(v.value))]); };
const REAL = { orGroup: { expressions: [{ filter: { fieldName: "platform", stringFilter: { value: "web" } } }, { filter: { fieldName: "countryId", stringFilter: { value: "IL" } } }] } };
const EV = ["car_lookup", "web_visit", "first_open", "share", "lookup_failed"], F = { andGroup: { expressions: [REAL, { filter: { fieldName: "eventName", inListFilter: { values: EV } } }] } };
const day = n => new Date(Date.now() + 2 * 36e5 - n * 864e5).toISOString().slice(0, 10), out = { at: new Date().toISOString(), parts: {} }, P = out.parts;
// the day of a release: the day from which link readers left the count (written once by the new dashboard's own clock, so before the release it must not exist), and its clock
for (const k of ["lv:visits-from", "lv:jobs"]) { const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); P[k] = r.status === 200 ? await r.text() : { status: r.status }; console.log(k, r.status); }
for (const n of [0, 1, 2]) { P["kv" + n] = await kv("lv:rt:" + day(n)); console.log("kv", n, P["kv" + n].status || "ok"); }
P.today = await ga("runReport", { dateRanges: [{ startDate: day(1), endDate: day(0) }], dimensions: [{ name: "dateHourMinute" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: F, limit: 20000 });
P.rt = await ga("runRealtimeReport", { dimensions: [{ name: "minutesAgo" }, { name: "platform" }, { name: "eventName" }], metrics: [{ name: "eventCount" }], dimensionFilter: F, limit: 2000 });
P.rtAll = await ga("runRealtimeReport", { dimensions: [{ name: "minutesAgo" }, { name: "platform" }], metrics: [{ name: "activeUsers" }, { name: "eventCount" }], dimensionFilter: REAL, limit: 400 });
console.log("google ok");
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/rt.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
// run 2
