// luchit-og offline test (ops 12.11.2026): the security headers, and the page itself passes through unchanged. No network.
let n = 0, bad = 0;
const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } else console.log("ok   " + m); };
const page = '<html><head><meta property="og:title" content="x"></head><body>hi</body></html>';
let car = null, title = "", desc = "";   // the made-up register row a preview reads, and the title and the line it writes
globalThis.fetch = async req => { const u = new URL(req.url || req);
  if (u.hostname === "data.gov.il") return new Response(JSON.stringify({ success: true, result: { records: car && /053cea08/.test(u.href) ? [car] : [] } }), { headers: { "content-type": "application/json" } });
  if (u.pathname.endsWith(".json")) return new Response("{}", { headers: { "content-type": "application/json" } });
  if (u.pathname === "/hsts") return new Response(page, { headers: { "content-type": "text/html", "strict-transport-security": "max-age=1" } });
  return new Response(page, { status: u.pathname === "/missing" ? 404 : 200, headers: { "content-type": "text/html; charset=utf-8" } }); };
globalThis.HTMLRewriter = class { on(sel, h) { if (sel === 'meta[property="og:title"]') h.element({ setAttribute: (k, v) => { title = v; } }); if (sel === 'meta[property="og:description"]') h.element({ setAttribute: (k, v) => { desc = v; } }); return this; } transform(r) { return r; } };
const W = await import("./worker.js"), go = (path, ua = "Mozilla/5.0") => W.default.fetch(new Request("https://luchit.app" + path, { headers: { "user-agent": ua } }), {}, {});
let r = await go("/");
ok(r.status === 200 && (await r.text()) === page, "the page passes through unchanged");
ok(r.headers.get("strict-transport-security") === "max-age=15552000" && r.headers.get("x-content-type-options") === "nosniff" && r.headers.get("referrer-policy") === "strict-origin-when-cross-origin", "HSTS, nosniff and Referrer-Policy on a page");
ok(/object-src 'none'/.test(r.headers.get("content-security-policy-report-only")) && !r.headers.has("content-security-policy"), "the CSP is Report-Only, never enforced");
r = await go("/fuel.json"); ok(r.headers.get("x-content-type-options") === "nosniff" && !r.headers.has("content-security-policy-report-only"), "JSON: the three headers, no CSP");
r = await go("/missing"); ok(r.status === 404 && r.headers.get("referrer-policy"), "a 404 keeps its status and gets the headers");
r = await go("/hsts"); ok(r.headers.get("strict-transport-security") === "max-age=1", "a header the origin sends is kept");
r = await go("/?plate=7654321", "facebookexternalhit/1.1"); ok(r.headers.get("x-content-type-options") === "nosniff", "a crawler's preview gets them too");
// the licence of a private car before its first test is "רישיון", not "טסט"; the day it ends is counted from today
const day = n => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10), road = m => { const d = new Date(); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - m, 1)).toISOString().slice(0, 7); };
const says = async o => { car = { mispar_rechev: 1, tozeret_nm: "קיה", kinuy_mishari: "PICANTO", sug_degem: "P", ...o }; title = ""; await go("/?plate=4444444", "WhatsApp/2.23"); return title.replace(/^.*? · /, ""); };
for (const [o, want] of [
  [{ moed_aliya_lakvish: road(6), tokef_dt: day(180), mivchan_acharon_dt: day(-185) }, /^רישיון בתוקף עד \d\d\/\d\d$/], [{ moed_aliya_lakvish: road(14), tokef_dt: day(-60) }, /^הרישיון לא בתוקף$/],
  [{ moed_aliya_lakvish: road(13), tokef_dt: day(-2) }, /^לא ברור אם הרישיון חודש$/], [{ moed_aliya_lakvish: road(30), tokef_dt: day(180) }, /^רישיון בתוקף עד/], [{ moed_aliya_lakvish: road(30), tokef_dt: day(180), mivchan_acharon_dt: day(-190) }, /^טסט בתוקף עד/], [{ moed_aliya_lakvish: road(50), tokef_dt: day(100) }, /^טסט בתוקף עד/], [{ moed_aliya_lakvish: road(80), tokef_dt: day(100) }, /^טסט בתוקף עד/],
  [{ moed_aliya_lakvish: road(6), tokef_dt: day(180), sug_degem: "M" }, /^טסט בתוקף עד/], [{ tokef_dt: day(180) }, /^טסט בתוקף עד/], [{ moed_aliya_lakvish: road(40), tokef_dt: day(-90) }, /^הרישיון לא בתוקף$/], [{ moed_aliya_lakvish: road(40), tokef_dt: day(-90), mivchan_acharon_dt: day(-455) }, /^הטסט לא בתוקף$/]]) {
  const t = await says(o); ok(want.test(t), `preview: ${JSON.stringify(o)} -> ${t}`); }
// the makers' names are the page's own: the same lines, and a few cars whose first word alone was nobody's name
const { readFileSync } = await import("node:fs"), read = f => readFileSync(new URL(f, import.meta.url), "utf8"), page0 = read("../../index.html");
const from = page0.indexOf("const COUNTRIES = ["), to = page0.indexOf("\n", page0.indexOf("const makeOf = n =>")) + 1;
ok(from > 0 && to - from > 3000 && read("./worker.js").includes(page0.slice(from, to)), "the makers' names are index.html's, word for word (COUNTRIES to makeOf)");
for (const [mk, md, want] of [["ב מ וו גרמניה", "X3 XDRIVE 30E", "BMW X3 XDRIVE 30E 2021"], ["בי ווי די סין", "ATTO 3", "BYD ATTO 3 2021"], ["בי ווי די סין", "BYD SEAL", "BYD SEAL 2021"], ["מרצדס בנץ גרמנ", "E200", "מרצדס-בנץ E200 2021"], ["טויוטה יפן", "COROLLA", "טויוטה COROLLA 2021"], ["לינק אנד קו סין", "02", "לינק אנד קו 02 2021"], ["סיטרואן צרפת", "+", "סיטרואן 2021"]]) {
  car = { mispar_rechev: 1, tozeret_nm: mk, kinuy_mishari: md, shnat_yitzur: 2021, sug_degem: "P", tokef_dt: day(100) }; title = ""; await go("/?plate=4444444", "WhatsApp/2.23"); ok(title.split(" · ")[0] === want, `preview: ${mk} ${md} -> ${title}`); }
// "unknown" in a register is no colour and no fuel
for (const [o, want] of [[{ tzeva_rechev: "לבן", sug_delek_nm: "בנזין" }, "בנזין · לבן"], [{ tzeva_rechev: "לא ידוע", sug_delek_nm: "בנזין" }, "בנזין"], [{ tzeva_rechev: " לא ידוע", sug_delek_nm: "לא ידוע קוד 0" }, "בעלויות, טסט, ריקולים, ק״מ ושווי משוער ממאגרי משרד התחבורה"]]) {
  desc = ""; await says({ tokef_dt: day(100), ...o }); ok(desc.split(". ")[0] === want, `preview line: ${JSON.stringify(o)} -> ${desc.split(". ")[0]}`); }
r = await go("/embed/box/"); { const c = r.headers.get("content-security-policy-report-only"); ok(!/frame-ancestors/.test(c) && /form-action 'self'/.test(c) && /object-src 'none'/.test(c), "the box other sites embed: no rule about frames, the rest of the CSP stays"); }
r = await go("/"); { const c = r.headers.get("content-security-policy-report-only"); ok(/frame-ancestors 'self';/.test(c) && /worker-src 'self' blob:;/.test(c), "any other page: the frame rule, and the document reader's worker is allowed"); }
{ let armed = 0; await W.default.fetch(new Request("https://luchit.app/"), {}, { passThroughOnException() { armed++; } }); ok(armed === 1, "an error in the Worker lets the visitor through to the page"); }
{ const x = await go("/go/fb?c=Kit_7!"); ok(x.status === 302 && x.headers.get("location") === "https://luchit.app/?utm_source=facebook&utm_medium=social&utm_campaign=kit_7", "a short link: the source, and the topic cleaned"); }
for (const [q, ua] of [["/?plate=7654321&s=txt", "Googlebot/2.1"], ["/?s=txt&plate=7654321", "Mozilla/5.0"], ["/?cmp=W10", "Mozilla/5.0"], ["/?compare=7654321", "bingbot/2.0"], ["/?plate=7654321", "facebookexternalhit/1.1"]]) { r = await go(q, ua); ok(r.headers.get("x-robots-tag") === "noindex", "noindex on " + q + " for " + ua); }
for (const q of ["/", "/?utm_source=facebook", "/model/camry-488/", "/fuel.json"]) { r = await go(q); ok(!r.headers.has("x-robots-tag"), "no robots header on " + q); }
console.log(bad ? `og test: ${bad} of ${n} checks FAILED` : `og test ok (${n} checks)`); process.exit(bad ? 1 : 0);
