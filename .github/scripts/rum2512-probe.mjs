// probe-perf branch only, never main. 25.12.2026, measurement thread (second round of the check, Dudu 25.12 05:24 UTC); from 28.12 the read of the day after a release.
// Cloudflare's visit counter only (no address, no plate in it), read-only; the answer goes out encrypted with .github/seo-data.pub.pem.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const SITES = JSON.parse(/const CF_SITES = (\[[^\]]*\])/.exec(fs.readFileSync(E.M_DIR + "/worker/live/worker.js", "utf8"))[1].replace(/'/g, '"'));
const ask = async (dims, from, to, extra = {}, limit = 5000) => {
  const query = `query($acc:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$acc}){rumPageloadEventsAdaptiveGroups(filter:$f,limit:${limit},orderBy:[${dims.split(" ")[0]}_ASC]){count sum{visits} avg{sampleInterval} dimensions{${dims}}}}}}`;
  const f = { AND: [{ datetime_geq: from, datetime_lt: to }, { siteTag_in: SITES }, extra] };
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f } }), signal: AbortSignal.timeout(30e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].rumPageloadEventsAdaptiveGroups.map(x => [...dims.split(" ").map(k => x.dimensions[k]), Math.round(x.sum.visits), x.count, x.avg?.sampleInterval]);
};
const out = { generated: new Date().toISOString(), parts: {} };
const part = async (k, f) => { try { out.parts[k] = await f(); } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } console.log(k, Array.isArray(out.parts[k]) ? "ok" : "error"); };
// Every load of the main page on the days written in .github/rum2512.json, by minute, with its country, system, browser and the site it came from: whose visit was
// it, a person's or a link reader's. Days of Israel. Exact rows only for about a week; the counter sometimes answers a day with nothing, so it is asked again.
const days = JSON.parse(fs.readFileSync(".github/rum2512.json", "utf8")).days; if (!Array.isArray(days) || !days.length || days.length > 8 || days.some(d => !/^20\d\d-\d\d-\d\d$/.test(d))) throw new Error("no days");
const off = d => +new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hour12: false }).format(new Date(d + "T00:00:00Z")), z = (d, h) => new Date(Date.parse(d + "T00:00:00Z") + h * 36e5).toISOString().slice(0, 19) + "Z";
for (const d of days) await part("home" + d, async () => { let r = []; for (let i = 0; i < 4 && !(r.length && r.every(x => x.at(-1) === 1)); i++) { if (i) await new Promise(x => setTimeout(x, 3000)); r = await ask("datetimeMinute countryName userAgentOS userAgentBrowser deviceType refererHost", z(d, -off(d)), z(d, 24 - off(d)), { requestPath: "/" }, 9000); } return r; });
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/rum.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
