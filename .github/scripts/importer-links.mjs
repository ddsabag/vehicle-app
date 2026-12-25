// Opens every importer recall page that the app and the pages link to (IMPORTER_RECALL in index.html) and prints what came back.
//   node .github/scripts/importer-links.mjs           all of them, one line each: status, final address, size, title
//   node .github/scripts/importer-links.mjs --check   Mondays (seo-check.yml): fails only when a page is gone (404, 410) or its domain no longer exists,
//                                                     and only when it says so twice, ten minutes apart. Importers' sites sometimes refuse GitHub's
//                                                     servers (403, no answer in time), and that says nothing about the link.
// Nothing about a car is sent.
import fs from "node:fs";
const CHECK = process.argv.includes("--check"), WAIT = Number(process.env.LINKS_WAIT ?? 600) * 1000;
const src = fs.readFileSync("index.html", "utf8").match(/const IMPORTER_RECALL = \[[\s\S]*?\n\];/);
if (!src) { console.log("::error::IMPORTER_RECALL was not found in index.html"); process.exit(1); }
const list = new Function(src[0] + "\nreturn IMPORTER_RECALL;")();
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const seen = new Set(), uniq = list.filter(e => e.url && !seen.has(e.url) && seen.add(e.url));
// {gone} the page or its domain does not exist; {line} what came back
const open = async e => {
  let line = "", gone = false;
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(e.url, {headers: {"User-Agent": UA, "Accept-Language": "he-IL,he;q=0.9", Accept: "text/html,*/*"}, redirect: "follow", signal: AbortSignal.timeout(30000)});
      const t = await r.text(), title = ((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim().slice(0, 90);
      gone = r.status === 404 || r.status === 410;
      line = `${r.status}\t${r.url === e.url ? "same address" : "-> " + r.url}\t${t.length} bytes\t${title}`;
      if (r.status < 500) break;
    } catch (x) { const code = x.cause && x.cause.code || x.name || x.message; gone = code === "ENOTFOUND"; line = "no answer\t" + code; }
  }
  return {e, gone, line};
};
const all = async l => Promise.all(l.map(open));
let got = await all(uniq);
for (const x of got) console.log(`${x.e.name}\t${x.e.url}\t${x.line}`);
if (CHECK) {
  let bad = got.filter(x => x.gone);
  if (bad.length) { console.log(`${bad.length} gone, asked again in ${WAIT / 1000} s`); await new Promise(r => setTimeout(r, WAIT)); bad = (await all(bad.map(x => x.e))).filter(x => x.gone); }
  for (const x of bad) console.log(`::error::the recall page of ${x.e.name} is gone: ${x.e.url} (${x.line.replace(/\t/g, " ")}). It is in IMPORTER_RECALL, index.html`);
  console.log(`${uniq.length} importer pages, ${bad.length} gone`);
  process.exit(bad.length ? 1 : 0);
}
