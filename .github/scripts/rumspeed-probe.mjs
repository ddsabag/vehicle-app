// probe-perf branch only, never main. 28.12.2026, measurement thread: how fast the site opens for real visitors in Israel, before a release and after it.
// Cloudflare's own visit counter (Web Vitals and page timing), read-only; nothing asks luchit.app. The last line of .github/rumspeed-run.txt is the last full
// day to read (YYYY-MM-DD). Four weeks that end on it, by week and by kind of device, for the main page and for the information pages; one row per question.
// The answer goes out encrypted with .github/seo-data.pub.pem on the branch rumspeed-out. The log has names of parts only.
import crypto from "node:crypto"; import fs from "node:fs";
const E = process.env, tok = String(E.CF_API_TOKEN || "").replace(/^Bearer\s+/i, "").trim(), acc = String(E.CF_ACCOUNT_ID || "").trim();
const SITES = JSON.parse(/const CF_SITES = (\[[^\]]*\])/.exec(fs.readFileSync(E.M_DIR + "/worker/live/worker.js", "utf8"))[1].replace(/'/g, '"'));
const last = fs.readFileSync(".github/rumspeed-run.txt", "utf8").trim().split("\n").pop().trim().split(" ")[0]; if (!/^\d{4}-\d\d-\d\d$/.test(last)) throw new Error("the last line must begin with a date");
const day = i => new Date(Date.parse(last + "T12:00:00Z") + i * 864e5).toISOString().slice(0, 10);
const gql = async (field, type, fields, filter) => {
  const query = `query($acc:String!,$f:${type}!){viewer{accounts(filter:{accountTag:$acc}){r:${field}(filter:$f,limit:50){count ${fields}}}}}`;
  const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { authorization: "Bearer " + tok, "content-type": "application/json" }, body: JSON.stringify({ query, variables: { acc, f: { AND: filter } } }), signal: AbortSignal.timeout(40e3) });
  const j = await r.json().catch(() => null); if (!r.ok || !j || j.errors) throw new Error("cloudflare " + r.status + " " + JSON.stringify(j?.errors || j).slice(0, 300));
  return j.data.viewer.accounts[0].r;
};
const VIT = "quantiles{largestContentfulPaintP50 largestContentfulPaintP75 largestContentfulPaintP90 interactionToNextPaintP75 cumulativeLayoutShiftP75 firstContentfulPaintP75}";
const PERF = "avg{sampleInterval} quantiles{pageLoadTimeP50 pageLoadTimeP75 firstContentfulPaintP50 firstContentfulPaintP75}";
const out = { generated: new Date().toISOString(), last, parts: {} }, jobs = [];
const span = (a, b) => ({ datetime_geq: day(a - 1) + "T22:00:00Z", datetime_lt: day(b) + "T22:00:00Z" });            // Israel's days (winter)
const W = { w1: span(-6, 0), w2: span(-13, -7), w3: span(-20, -14), w4: span(-27, -21), all: span(-27, 0) };
const PAGES = { main: { requestPath: "/" }, info: { AND: [{ requestPath_neq: "/" }, { requestPath_notlike: "/live%" }] } };
for (const [p, pf] of Object.entries(PAGES)) for (const dev of ["mobile", "desktop"]) for (const [w, wf] of Object.entries(W)) {
  const f = [wf, { siteTag_in: SITES }, { countryName: "IL" }, { deviceType: dev }, pf];
  jobs.push([`vit ${p} ${dev} ${w}`, "rumWebVitalsEventsAdaptiveGroups", "AccountRumWebVitalsEventsAdaptiveGroupsFilter_InputObject", VIT, f]);
  jobs.push([`perf ${p} ${dev} ${w}`, "rumPerformanceEventsAdaptiveGroups", "AccountRumPerformanceEventsAdaptiveGroupsFilter_InputObject", PERF, f]);
}
let at = 0; await Promise.all([0, 1, 2].map(async () => { while (at < jobs.length) { const [k, ...q] = jobs[at++];
  for (let i = 0; i < 3; i++) { try { out.parts[k] = await gql(...q); if (out.parts[k].length && out.parts[k][0].count) break; } catch (e) { out.parts[k] = { error: String(e.message || e).slice(0, 300) }; } await new Promise(x => setTimeout(x, 2500)); }
  console.log(k, Array.isArray(out.parts[k]) ? "ok" : "error"); } }));
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/rumspeed.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted");
