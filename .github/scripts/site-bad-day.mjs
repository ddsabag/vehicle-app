// A bad day, played on copies of the site on this runner (nothing here touches luchit.app, and nothing is sent): the page is broken on purpose, one way
// at a time, built by the real web-build.mjs, served on 127.0.0.1 and read by the real site-smoke.mjs, as after every deploy. What must come out:
// which of its checks rings, and what a visitor sees. Both trees: the new version (this branch) and main (what is live today).
// Never prints a plate or a text shown after a car was checked: only the names of the findings.
import fs from "node:fs"; import path from "node:path"; import http from "node:http"; import { execFileSync, spawn } from "node:child_process";
const ROOT = process.cwd(), W = "/tmp/bad", sh = (c, cwd = ROOT) => execFileSync("bash", ["-c", c], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64e6 });
fs.rmSync(W, { recursive: true, force: true }); fs.mkdirSync(W, { recursive: true });
sh(`mkdir -p /tmp/minify && cd /tmp/minify && npm init -y >/dev/null && npm i --ignore-scripts --no-audit --no-fund terser@5.51.2 >/dev/null`);
sh("git fetch -q --depth=1 origin main && git worktree add -q --detach /tmp/tree-main FETCH_HEAD");
const TREES = { version: ROOT, main: "/tmp/tree-main" };
const once = (s, a, b) => { const i = s.indexOf(a); if (i < 0) throw new Error("not found: " + a.slice(0, 60)); return s.slice(0, i) + b + s.slice(i + a.length); };
const bigScript = s => { const L = [...s.matchAll(/<script>([\s\S]*?)<\/script>/g)].sort((a, b) => b[1].length - a[1].length)[0]; return L.index + "<script>".length; };
const FAULTS = [
  ["healthy", "nothing is broken", s => s],
  ["crash", "the page's script throws at its first line", s => { const i = bigScript(s); return s.slice(0, i) + '\nthrow new Error("planned");\n' + s.slice(i); }],
  ["late-crash", "the script throws in the middle: when a number is sent", s => s.replaceAll('addEventListener("submit"', 'addEventListener("submitt"')],
  ["box", "the number box has another id", s => s.replaceAll('id="plate"', 'id="plate2"')],
  ["hidden", "the page is there and nothing of it is seen", s => once(s, "</head>", "<style>body{display:none!important}</style></head>")],
  ["data", "the ministry's address is misspelled", s => s.replaceAll("data.gov.il/api", "data.gov.invalid/api")],
  ["syntax", "a bracket is missing in the script", s => { const i = bigScript(s); return s.slice(0, i) + "\nconst broken = {;\n" + s.slice(i); }],
  ["models-json", "models.json is cut in the middle", null, d => { const f = path.join(d, "models.json"), t = fs.readFileSync(f, "utf8"); fs.writeFileSync(f, t.slice(0, t.length >> 1)); }],
  ["no-magazine", "the magazine's page was deleted", null, d => fs.rmSync(path.join(d, "magazine/index.html"))],
];
const TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", json: "application/json", xml: "application/xml", png: "image/png", css: "text/css", woff2: "font/woff2", txt: "text/plain", ico: "image/x-icon" };
const serve = dir => new Promise(ok => { const s = http.createServer((q, r) => {
  let p = decodeURIComponent(new URL(q.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
  const f = path.join(dir, path.normalize(p)); if (q.method === "GET" && f.startsWith(dir) && fs.existsSync(f) && fs.statSync(f).isFile()) { r.writeHead(200, { "content-type": TYPES[f.split(".").pop()] || "application/octet-stream" }); r.end(fs.readFileSync(f)); } else { r.writeHead(404); r.end("no"); }
}); s.listen(0, "127.0.0.1", () => ok(s)); });
const run = (cmd, args, opt) => new Promise(ok => { const t0 = Date.now(), p = spawn(cmd, args, opt); let out = ""; p.stdout.on("data", d => out += d); p.stderr.on("data", d => out += d); p.on("close", code => ok({ code, out, s: Math.round((Date.now() - t0) / 1000) })); });
const { chromium } = await import("playwright");
const browser = await chromium.launch(), rows = [];
async function one(tree, [id, say, page, files]) {
  const src = `${W}/${tree}-${id}`, dir = TREES[tree];
  sh(`mkdir -p ${src} && git -C ${dir} archive HEAD | tar -x -C ${src} && mkdir -p ${src}/.github/scripts/node_modules && cp -r /tmp/minify/node_modules/. ${src}/.github/scripts/node_modules/ && ln -s ${ROOT}/node_modules ${src}/node_modules`);
  try { if (page) { const f = `${src}/index.html`, a = fs.readFileSync(f, "utf8"), b = page(a); if (id !== "healthy" && a === b) throw new Error("the fault was not planted"); fs.writeFileSync(f, b); } if (files) files(src); } catch (e) { rows.push([tree, id, say, "NOT PLANTED: " + e.message]); return; }
  const b = await run("node", [".github/scripts/web-build.mjs", "site"], { cwd: src });
  if (b.code) { rows.push([tree, id, say, `the build stops (code ${b.code}: ${(b.out.match(/(SyntaxError|JS_Parse_Error|Error)[^\n]{0,80}/) || ["?"])[0]}), so nothing is deployed`]); return; }
  const s = await serve(`${src}/site`), site = `http://127.0.0.1:${s.address().port}/`;
  // what a visitor sees on the home page after ten seconds, before any number is typed
  const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, locale: "he-IL" }), pg = await ctx.newPage(); let errs = 0; pg.on("pageerror", () => errs++);
  await pg.goto(site, { waitUntil: "domcontentloaded" }).catch(() => {}); await new Promise(r => setTimeout(r, 10000));
  const sees = await pg.evaluate(() => { const n = document.getElementById("notUp"), t = document.body.innerText.replace(/\s+/g, " ").trim(); return n ? "the page's own notice: " + n.innerText.replace(/\s+/g, " ").slice(0, 170) : t.length < 40 ? "an empty page" : `a page of ${t.length} letters that begins «${t.slice(0, 60)}»`; }).catch(e => "?" + e.message.slice(0, 60));
  await ctx.close();
  const env = { PATH: process.env.PATH, HOME: process.env.HOME, SITE: site, DRY_RUN: "1", GITHUB_EVENT_NAME: "workflow_dispatch", ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}) };
  const r = await run("node", [".github/scripts/site-smoke.mjs"], { cwd: src, env }); s.close();
  const m = r.out.match(/\n(\[\n[\s\S]*?\n\])/), L = m ? JSON.parse(m[1]) : [];
  rows.push([tree, id, say, { finds: L.map(p => p.id + (p.urgent ? "!" : "")), why: Object.fromEntries(L.filter(p => p.id === "lookup" || p.id === "home").map(p => [p.id, String(p.raw || p.detail).replace(/https?:\S+/g, "").slice(0, 110)])), ok: /all checks passed/.test(r.out), lookup: (r.out.match(/lookup ok in \d+ms/) || [""])[0], secs: r.s, errs, sees, code: r.code, tail: L.length || /all checks/.test(r.out) ? "" : r.out.slice(-300) }]);
}
const jobs = Object.keys(TREES).flatMap(t => FAULTS.map(f => [t, f]));
await Promise.all([0, 1, 2].map(async () => { while (jobs.length) { const [t, f] = jobs.shift(); try { await one(t, f); } catch (e) { rows.push([t, f[0], f[1], "CRASH " + String(e.message).slice(0, 200)]); } } }));
await browser.close();
const base = {}; for (const [t, id, , r] of rows) if (id === "healthy" && r.finds) base[t] = r.finds;
for (const t of Object.keys(TREES)) { console.log(`\n== ${t}`); for (const [id] of FAULTS) { const row = rows.find(r => r[0] === t && r[1] === id); if (!row) continue; const r = row[3];
  if (typeof r === "string") { console.log(`${id} (${row[2]}): ${r}`); continue; }
  console.log(`${id} (${row[2]}): new findings [${r.finds.filter(x => !(base[t] || []).includes(x)).join(", ") || "none"}] of all [${r.finds.join(", ")}] · ${r.lookup || "no lookup"} · ${r.secs} s · page errors ${r.errs} · sees: ${r.sees}${Object.keys(r.why).length ? " · why " + JSON.stringify(r.why) : ""}${r.tail ? " · TAIL " + r.tail : ""}`); } }
console.log("\n! = rings at once (critical). og, go, carlink, forms, certcheck fail in every copy: there is no Worker and no certificate on this machine.");
