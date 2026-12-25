// How many requests really reached each Worker, by hour, against real page loads: Cloudflare's own counters, before and after the change of
// 24.12.2026 12:59 UTC. The numbers leave the run sealed (.github/seo-data.pub.pem); the log says only what was read.
import fs from "node:fs"; import crypto from "node:crypto"; import zlib from "node:zlib";
const E = process.env, clean = s => (/Bearer ([A-Za-z0-9_-]{30,})/.exec(s || "") || [, String(s || "").trim()])[1];
const tok = { stats: clean(E.CF_API_TOKEN), zone: clean(E.CLOUDFLARE_API_TOKEN) };
const gql = async (key, query, variables) => { const r = await fetch("https://api.cloudflare.com/client/v4/graphql", { method: "POST", headers: { Authorization: "Bearer " + tok[key], "content-type": "application/json" }, body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(60000) }); const j = await r.json().catch(() => null); return { ok: r.ok && !!j && !j.errors, status: r.status, err: j?.errors?.[0]?.message, data: j?.data }; };
const out = { at: new Date().toISOString(), workers: [], loads: [], zone: [], notes: [] };
const from = Date.parse("2026-12-18T00:00:00Z"), now = Date.now(), DAY = 864e5, iso = t => new Date(t).toISOString().slice(0, 19) + "Z";
const SITES = ["03eb6fb7a75440649781d7a00b29c4ff", "5c0a33a14f5f4201b25fd680a29ae723"];
for (let t = from; t < now; t += DAY) {
  const a = iso(t), b = iso(Math.min(t + DAY, now));
  const w = await gql("stats", "query($a:String!,$f:AccountWorkersInvocationsAdaptiveFilter_InputObject){viewer{accounts(filter:{accountTag:$a}){workersInvocationsAdaptive(limit:5000,filter:$f){sum{requests} dimensions{scriptName datetimeHour status}}}}}", { a: E.CF_ACCOUNT_ID, f: { datetime_geq: a, datetime_lt: b } });
  if (!w.ok) out.notes.push(`workers ${a}: ${w.status} ${w.err}`); else for (const x of w.data.viewer.accounts[0]?.workersInvocationsAdaptive || []) out.workers.push([x.dimensions.datetimeHour, x.dimensions.scriptName, x.dimensions.status, x.sum.requests]);
  const l = await gql("stats", "query($a:String!,$f:AccountRumPageloadEventsAdaptiveGroupsFilter_InputObject){viewer{accounts(filter:{accountTag:$a}){rumPageloadEventsAdaptiveGroups(limit:5000,filter:$f){count sum{visits} dimensions{datetimeHour requestPath}}}}}", { a: E.CF_ACCOUNT_ID, f: { AND: [{ datetime_geq: a, datetime_lt: b }, { siteTag_in: SITES }] } });
  const kind = p => p === "/" || p === "/index.html" ? "home" : p.startsWith("/live") ? "live" : "page";
  if (!l.ok) out.notes.push(`loads ${a}: ${l.status} ${l.err}`); else for (const x of l.data.viewer.accounts[0]?.rumPageloadEventsAdaptiveGroups || []) out.loads.push([x.dimensions.datetimeHour, kind(x.dimensions.requestPath), x.count]);
}
// the zone's own request counter, by kind of address: may be closed to both keys
const edge = JSON.parse(fs.readFileSync(".github/edge.json", "utf8")).noWorker.map(p => p.replace("luchit.app", "").replace(/\*$/, ""));
const cls = p => edge.some(e => p.startsWith(e)) ? "file" : p.startsWith("/api/") ? "api" : p.startsWith("/live") ? "live" : "og";
for (const key of ["stats", "zone"]) {
  let id = E.ZONE; if (!id) { const z = await (await fetch("https://api.cloudflare.com/client/v4/zones?name=luchit.app", { headers: { Authorization: "Bearer " + tok.zone } })).json(); id = z.result?.[0]?.id; }
  let any = false;
  for (let t = Math.max(from, now - 7 * DAY); t < now; t += DAY / 4) {
    const r = await gql(key, "query($z:String!,$f:ZoneHttpRequestsAdaptiveGroupsFilter_InputObject){viewer{zones(filter:{zoneTag:$z}){httpRequestsAdaptiveGroups(limit:9999,filter:$f){count dimensions{datetimeHour clientRequestPath edgeResponseStatus}}}}}", { z: id, f: { datetime_geq: iso(t), datetime_lt: iso(Math.min(t + DAY / 4, now)), requestSource: "eyeball" } });
    if (!r.ok) { out.notes.push(`zone (${key}) ${iso(t)}: ${r.status} ${r.err}`); if (/access|permission|authoriz/i.test(r.err || "")) break; continue; }
    any = true; const m = new Map();
    for (const x of r.data.viewer.zones[0]?.httpRequestsAdaptiveGroups || []) { const k = x.dimensions.datetimeHour + "|" + cls(x.dimensions.clientRequestPath) + "|" + x.dimensions.edgeResponseStatus; m.set(k, (m.get(k) || 0) + x.count); }
    for (const [k, n] of m) out.zone.push([...k.split("|"), n]);
  }
  if (any) break;
}
for (const n of [...new Set(out.notes.map(x => x.replace(/ 20\d\d-.*?Z/, "")))]) console.log("note:", n.replace(/token\.[0-9a-f]{8,}/g, "token").slice(0, 200));
console.log(`read: Workers ${out.workers.length} lines, page loads ${out.loads.length} lines, the zone's requests ${out.zone.length} lines`);
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", key, iv), data = Buffer.concat([c.update(JSON.stringify({ gz: zlib.gzipSync(JSON.stringify(out)).toString("base64") })), c.final()]);
fs.writeFileSync(process.argv[2], JSON.stringify({ ek: crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") }));

console.log("SEALED " + Buffer.from(fs.readFileSync(process.argv[2])).toString("base64"));
