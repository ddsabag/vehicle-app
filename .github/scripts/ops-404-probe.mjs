// One-off, read-only (ops, 24.12.2026): how long an answer "not found" is kept, at the edge and in the browser. GET only.
const H = ["cache-control", "cf-cache-status", "age", "expires", "content-type", "server", "x-luchit-version", "x-github-request-id", "etag"];
const get = async p => { const r = await fetch("https://luchit.app" + p, { redirect: "manual", headers: { "user-agent": "luchit-smoke/1.0" }, signal: AbortSignal.timeout(15000) }); const b = await r.text();
  return [r.status, b, Object.fromEntries(H.map(k => [k, r.headers.get(k)]).filter(x => x[1]))]; };
const [, home] = await get("/"), app = /src="(\/app\.[0-9a-f]+\.js)"/.exec(home)[1], n = Date.now().toString(16).slice(-10).padStart(10, "0");
for (const p of [app, `/app.${n}.js`, `/lib/none-${n}.js`, `/fonts/none-${n}.woff2`, `/brand/none-${n}.png`, `/none-${n}.png`, `/none-${n}.json`, `/none-${n}.html`, `/none-${n}`, `/magazine/none-${n}/`, `/go/none`, "/sw.js", "/manifest.json"])
  for (let i = 1; i <= 2; i++) { const [s, b, h] = await get(p); console.log(p.replace(n, "<none>"), "| try", i, "|", s, b.length, JSON.stringify(h)); }
