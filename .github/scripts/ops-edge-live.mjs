// One-off, read-only look at the live site after the release of 24.12.2026 (.github/edge.json): which addresses still pass through the Worker
// luchit-og (it adds a referrer-policy header) and which reach the site straight, with and without a query; the links, the previews and the
// domain's registration. GET only, about 60 requests; the plate is the sample car.
const D = "https://luchit.app", UA = { "user-agent": "Mozilla/5.0 (compatible; luchit-smoke/1.0)" };
let bad = 0;
const get = async (p, h = {}) => { const t0 = performance.now(); try { const r = await fetch(p.startsWith("http") ? p : D + p, { headers: { ...UA, ...h }, redirect: "manual", signal: AbortSignal.timeout(20000) }); const b = await r.arrayBuffer(); return { s: r.status, h: r.headers, b: Buffer.from(b), ms: Math.round(performance.now() - t0) }; } catch (e) { return { s: String(e.cause?.code || e.name), h: new Headers(), b: Buffer.alloc(0), ms: 0 }; } };
const worker = r => r.h.has("referrer-policy");
const say = (ok, line) => { if (!ok) bad++; console.log(ok ? "ok  " : "BAD ", line); };
const edge = await (await fetch("https://raw.githubusercontent.com/ddsabag/vehicle-app/main/.github/edge.json")).json();
// a real address for every pattern: files whose name carries a version are read from the page itself
const home = await get("/"), html = home.b.toString("utf8");
say(home.s === 200 && worker(home), `/ -> ${home.s}, through the Worker (headers and previews), ${home.ms} ms`);
const app = (html.match(/(?:src|href)="\/?(app\.[^"?]+)"/) || [])[1], lib = [...html.matchAll(/["'(]\/?(lib\/[^"')?]+)/g)].map(m => m[1]).slice(0, 4);
const real = { "lib/": lib.length ? lib : ["lib/qrcode.js"], "app.": app ? [app] : [], "og": ["og.png", "og-ok.png"], "icon-": ["icon-192.png", "icon-512.png"] };
for (const pat of edge.noWorker) {
  const stem = pat.replace("luchit.app/", "").replace(/\*$/, ""), files = real[stem] || [stem];
  if (!files.length) { say(false, `${stem}*: no address found on the page`); continue; }
  for (const f of files) for (const q of ["", "?v=probe"]) {
    const r = await get("/" + f + q);
    say(r.s === 200 && !worker(r) && r.b.length > 20, `/${f}${q} -> ${r.s} ${(r.h.get("content-type") || "").split(";")[0]} ${r.b.length > 20 ? "with content" : "EMPTY"}, ${worker(r) ? "STILL THROUGH THE WORKER" : "straight"}, ${r.h.get("cf-cache-status") || "-"} ${r.h.get("cache-control") || "-"} ${r.ms} ms`);
  }
}
// the pages stay with the Worker
for (const p of ["/check/", "/magazine/", "/model/", "/privacy.html", "/?plate=7654321", "/robots.txt", "/sitemap.xml"]) { const r = await get(p); say(r.s === 200 && worker(r), `${p} -> ${r.s}, ${worker(r) ? "through the Worker" : "WITHOUT the Worker"} ${r.ms} ms`); }
// links and previews
for (const p of ["/go/fb", "/go/ig", "/go/tt"]) { const r = await get(p); say(r.s === 302, `${p} -> ${r.s} ${(r.h.get("location") || "").slice(0, 90)}`); }
{ const r = await get("/?plate=7654321&s=wa", { "user-agent": "WhatsApp/2.23.20.0" }), t = (r.b.toString("utf8").match(/<meta property="og:title" content="([^"]*)"/) || [])[1]; say(r.s === 200 && !!t, `preview of the sample car for WhatsApp -> ${r.s}, og:title ${t ? "present" : "missing"}: ${t || ""}`); }
{ const r = await get("/api/confirm?token=probe"); say([302, 400, 410].includes(r.s), `/api/confirm with a bad token -> ${r.s}`); }
{ const r = await get("/live"); say([301, 302].includes(r.s), `/live without a sign-in -> ${r.s} (${(r.h.get("location") || "").replace(/\?.*/, "").slice(0, 60)})`); }
{ const r = await get("/no-such-page-probe"); say(r.s === 404, `a page that does not exist -> ${r.s}`); }
{ const r = await get("/.github/edge.json"); say(r.s === 404, `the settings file itself is not on the site -> ${r.s}`); }
// the domain's registration, public: locks, end date, name servers
for (const u of ["https://pubapi.registry.google/rdap/domain/luchit.app", "https://rdap.org/domain/luchit.app"]) { const r = await get(u, { accept: "application/rdap+json" }); if (r.s !== 200) { console.log("rdap", u, r.s, r.h.get("location") || ""); continue; }
  const j = JSON.parse(r.b.toString("utf8")); console.log("rdap status:", (j.status || []).join(", "), "| events:", (j.events || []).map(e => `${e.eventAction} ${String(e.eventDate).slice(0, 10)}`).join(", "), "| ns:", (j.nameservers || []).map(n => n.ldhName).join(", "), "| dnssec:", JSON.stringify(j.secureDNS?.delegationSigned)); break; }
console.log(bad ? `${bad} BAD` : "all as expected");
