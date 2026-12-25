// The short source links (luchit.app/go/<code>, in every bio, post and printed code) on a day when the site's Worker does not run. The Worker
// (worker/og) answers them; when the account's free requests of the day end, Cloudflare lets visitors through to GitHub Pages (.github/edge.json), the
// site stays up, and these links alone would have led to "page not found" (full check 24.12.2026). web-build.mjs writes go/<code>.html for every
// code: GitHub serves it at /go/<code> with the query kept, and it goes on to the home page with the same campaign tags as goLink(). While the
// Worker runs nobody reaches these files. The codes are written in one place, GO in worker/og/worker.js.
//   node .github/scripts/go-pages.mjs --selftest   offline: every code and topic lands where the Worker would send it
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
const src = fs.readFileSync(new URL("../../worker/og/worker.js", import.meta.url), "utf8");
const og = await import("data:text/javascript," + encodeURIComponent(src));   // read as a module whatever the Node version (the folder has no package.json)

const page = to => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>לוחית</title><meta name="robots" content="noindex">
${to ? `<script>location.replace("${to[0]}"+((new URLSearchParams(location.search).get("c")||"").toLowerCase().replace(/[^a-z0-9_]/g,"").slice(0,24)||"${to[1]}"))</script>` : `<script>location.replace("/")</script>`}
<noscript><meta http-equiv="refresh" content="0;url=${to ? (to[0] + to[1]).replaceAll("&", "&amp;") : "/"}"></noscript></head>
<body><p><a href="/">לוחית, בדיקת רכב לפי מספר רישוי</a></p></body></html>
`;
export function goPages(outDir) {
  const dir = path.join(outDir, "go"); fs.mkdirSync(dir, { recursive: true });
  for (const [code, [source, medium, topic]] of Object.entries(og.GO)) fs.writeFileSync(path.join(dir, code + ".html"), page([`/?utm_source=${source}&utm_medium=${medium}&utm_campaign=`, topic]));
  fs.writeFileSync(path.join(dir, "index.html"), page(null));   // /go and /go/ alone: the home page, as the Worker does
  return Object.keys(og.GO).length;
}

if (process.argv[1]?.endsWith("go-pages.mjs") && process.argv.includes("--selftest")) {
  let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } };
  const os = await import("node:os"), out = fs.mkdtempSync(path.join(os.tmpdir(), "go-"));
  goPages(out);
  const file = c => fs.readFileSync(path.join(out, "go", c ? c + ".html" : "index.html"), "utf8");
  const lands = (c, q) => { let to = ""; vm.runInNewContext(/<script>([\s\S]*?)<\/script>/.exec(file(c))[1], { URLSearchParams, location: { search: q, replace: u => { to = u; } } }); return to; };
  const worker = async (c, q) => (await og.default.fetch(new Request(`https://luchit.app/go/${c}${q}`), {}, {})).headers.get("location").replace("https://luchit.app", "");
  for (const c of [...Object.keys(og.GO), ""]) for (const q of ["", "?c=kit_1224", "?c=Kit-12!24", "?c=" + "a".repeat(40), "?c=%D7%90", "?x=1&c=ig_bio", "?c="]) {
    const [a, b] = [lands(c, q), await worker(c, q)]; ok(a === b, `/go/${c}${q}: the page sends to ${a}, the Worker to ${b}`); }
  ok(Object.keys(og.GO).length >= 10 && fs.readdirSync(path.join(out, "go")).length === Object.keys(og.GO).length + 1, "a page for every code, and one for /go/ alone");
  ok(fs.readdirSync(path.join(out, "go")).every(f => /name="robots" content="noindex"/.test(fs.readFileSync(path.join(out, "go", f), "utf8"))), "none of them asks to be indexed");
  ok(/<noscript><meta http-equiv="refresh" content="0;url=\/\?utm_source=facebook&amp;utm_medium=social&amp;utm_campaign=post"><\/noscript>/.test(file("fb")), "without JavaScript: the default topic");
  const wb = fs.readFileSync(new URL("./web-build.mjs", import.meta.url), "utf8"); ok(/^goPages\(OUT\);/m.test(wb), "web-build.mjs writes them into the site");
  console.log(bad ? `go-pages selftest: ${bad} of ${n} checks FAILED` : `go-pages selftest ok (${n} checks)`); process.exit(bad ? 1 : 0);
}
