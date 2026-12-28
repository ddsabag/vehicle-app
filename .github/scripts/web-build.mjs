// Builds the website for publishing (the GitHub Pages workflow runs this): the page's big inline script moves out to a minified,
// content-hashed app.<hash>.js that loads with defer, so the browser can paint the page before it downloads and compiles ~350 KB of JS.
// The source stays as it is (index.html keeps its inline script: the Android app, the checks and the other scripts read it that way).
// Usage: node .github/scripts/web-build.mjs [outDir=site]   (needs terser: npm i terser@5 next to this script or in a parent folder)
import fs from "node:fs"; import path from "node:path"; import crypto from "node:crypto";
import {minify} from "terser";
import {goPages} from "./go-pages.mjs";

const OUT = path.resolve(process.argv[2] || "site");
const SKIP = new Set([".git", ".github", "android", "worker", "analytics", "analytics-flows", "node_modules", "site", "ui-contract.json", "ui-guardian-baseline.json", "ui-lint-baseline.json", "README.md", "LICENSE", "service.json", "service.bin", "docs", "selftest", "ui-flows", "ui-shots", "cat-data"]);   // docs: the magazine's writing rules; selftest, ui-flows, ui-shots: stray outputs of checks; cat-data: the catalogue that recall-lists.sh reads (70 MB)
// the year beside © is the year of the build, on every page: the pages are typed or generated with the year they were written in
const withYear = (t) => t.replace(/© 20\d\d(?= (?:לוחית|כל הזכויות|Dudu))/g, `© ${new Date().getFullYear()}`);
fs.rmSync(OUT, {recursive: true, force: true});
(function copy(src, dst) {
  fs.mkdirSync(dst, {recursive: true});
  for (const e of fs.readdirSync(src, {withFileTypes: true})) {
    if (src === "." && SKIP.has(e.name)) continue;
    const s = path.join(src, e.name), d = path.join(dst, e.name);
    if (e.isDirectory()) copy(s, d); else if (/\.html$/.test(e.name)) fs.writeFileSync(d, withYear(fs.readFileSync(s, "utf8"))); else if (!/\.(?:py|md)$/.test(e.name)) fs.copyFileSync(s, d);
  }
})(".", OUT);
// a data file that is not whole stops the build, and the site of before stays up: the page reads these files as they are, and until 28.12.2026 a models.json cut in the middle passed every check
const torn = fs.readdirSync(OUT, {recursive: true}).filter(f => f.endsWith(".json")).flatMap(f => { try { JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8")); return []; } catch (e) { return [`${f}: ${e.message}`]; } });
if (torn.length) throw new Error("not whole JSON: " + torn.slice(0, 5).join(" · "));
goPages(OUT);   // go/<code>.html: the short source links on a day when the site's Worker does not run (ops, go-pages.mjs)

const file = path.join(OUT, "index.html");
const html = fs.readFileSync(file, "utf8");
// the page's own code is the biggest plain <script> block
const blocks = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)];
const big = blocks.sort((a, b) => b[1].length - a[1].length)[0];
if (!big || big[1].length < 100000) throw new Error("app script not found");
if (/<\/script/i.test(big[1])) throw new Error("script text contains a closing script tag");
const r = await minify(big[1], {compress: {passes: 1}, mangle: {toplevel: false}, format: {comments: /^!/}});
if (r.error || !r.code) throw new Error("minify failed");
const hash = crypto.createHash("sha256").update(r.code).digest("hex").slice(0, 10);
const name = `app.${hash}.js`;
fs.writeFileSync(path.join(OUT, name), r.code);
// a file that did not arrive is asked for once more past every cache, and only then the page is loaded again: a page kept from before a release names a file that is gone
const again = "var s=document.createElement('script');s.src=this.src+'?r='+Date.now();s.onerror=function(){if(!/[?&]r=1/.test(location.search))location.replace(location.pathname+(location.search?location.search+'&':'?')+'r=1'+(window.goHash?goHash():location.hash))};document.head.appendChild(s)";
// the remarks inside the page's style stay in the source as well: no browser reads them, and they were a sixth of what a phone downloads for the page itself (25.12.2026).
// The strings go first, so that a "/*" inside one is left alone
const plainStyle = (t) => t.replace(/(<style[^>]*>)([\s\S]*?)(<\/style>)/g, (m, open, css, close) => open + css.replace(/("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')|\/\*[\s\S]*?\*\//g, (x, string) => string || "").replace(/\n\s*(?=\n)/g, "") + close);
fs.writeFileSync(file, plainStyle(html.replace(big[0], () => `<script src="/${name}" defer onerror="${again}"></script>`)));
console.log(`index.html ${html.length} -> ${fs.statSync(file).size} bytes; ${name} ${big[1].length} -> ${r.code.length} bytes`);
