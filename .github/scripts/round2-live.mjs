// round2-live.mjs: right after a release, a few pages of luchit.app read as a visitor gets them and laid beside the same pages in the commit the site says it serves (build.txt).
// About 25 small requests, one a second; nothing is written. Counts, addresses and public page text only.
//   node .github/scripts/round2-live.mjs            (a run on GitHub: inspect.yml, script round2-live.mjs)
import {execFileSync} from "node:child_process";
const SITE = "https://luchit.app/", log = m => console.log("SCRIPT " + m), git = (...a) => execFileSync("git", a, {encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "ignore"]});
const PAGES = `index.html model/octavia-676/ model/cruze-751/ model/astra-188/ model/c4-spacetourer-496/ model/5008-739/ model/zeekr-x-1556/ model/118i-143/ model/roomster-676/ brand/audi/ brand/skoda/ brand/subaru/
 check/settlements/ check/license-fee/ check/test/ check/recall/ check/owners/ check/off-road/ guide/buy-used-car/ about/ magazine/ magazine/2026-11/ magazine/newmodels-2026-q3/ magazine/offroad-2026-10/ magazine/offroad-2026-11/ magazine/fuel-2026/`.split(/\s+/);
const FILES = ["sitemap.xml", "robots.txt", "llms.txt", "magazine/feed.json"];
async function get(u) { for (let i = 0; i < 3; i++) { try { const r = await fetch(SITE + u + (u.includes("?") ? "&" : "?") + "look=" + Date.now(), {headers: {"cache-control": "no-cache", "user-agent": "luchit-release-look"}, signal: AbortSignal.timeout(30000)}); return {status: r.status, robots: r.headers.get("x-robots-tag") || "", body: await r.text()}; } catch (e) { if (i === 2) return {status: 0, robots: "", body: "", error: e.message}; await new Promise(r => setTimeout(r, 4000)); } } }
const year = t => t.replace(/© 20\d\d/g, "© YEAR");
const ent = t => t.replace(/&(?:amp|#38);/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
const words = h => ent(year(h).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, " ").replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const one = (h, re) => ent((h.match(re) || [])[1] || "").trim();
const head = h => ({title: one(h, /<title>([\s\S]*?)<\/title>/), description: one(h, /<meta name="description" content="([^"]*)"/), canonical: one(h, /<link rel="canonical" href="([^"]*)"/), robots: one(h, /<meta name="robots" content="([^"]*)"/), picture: one(h, /<meta property="og:image" content="([^"]*)"/), h1: words(one(h, /<h1[^>]*>([\s\S]*?)<\/h1>/))});
const ld = h => [...h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.stringify(JSON.parse(m[1])); } catch { return "BROKEN"; } });
const first = (a, b) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; const s = Math.max(0, i - 40); return `live «${a.slice(s, i + 60)}» commit «${b.slice(s, i + 60)}»`; };
const sha = (await get("build.txt")).body.trim().split(/\s/)[0];
if (!/^[0-9a-f]{40}$/.test(sha)) { log("build.txt does not name a commit: " + sha.slice(0, 60)); process.exit(1); }
try { git("cat-file", "-e", sha + "^{commit}"); } catch { git("fetch", "-q", "--depth=1", "origin", sha); }
const main = git("ls-remote", "origin", "refs/heads/main").slice(0, 40);
log(`the site serves ${sha.slice(0, 9)}; main is ${main.slice(0, 9)}${main === sha ? "" : " (NOT the same: a deploy may still be running)"}`);
let bad = 0, same = 0; const say = (p, t) => { bad++; log(`DIFFERENT ${p}: ${t}`); };
for (const p of PAGES) {
  const r = await get(p === "index.html" ? "" : p), f = p.endsWith("/") ? p + "index.html" : p; let src; try { src = git("show", `${sha}:${f}`); } catch { say(p, "no such page in the commit"); continue; }
  const n = bad;
  if (r.status !== 200) { say(p, `status ${r.status} ${r.error || ""}`); continue; }
  if (/noindex/i.test(r.robots)) say(p, "x-robots-tag " + r.robots);
  const a = head(r.body), b = head(src); for (const k of Object.keys(b)) if (year(a[k]) !== year(b[k])) say(p, `${k}: ${first(a[k], b[k])}`);
  const x = words(r.body), y = words(src); if (x !== y) say(p, "text: " + first(x, y));
  const c = ld(r.body), d = ld(src); if (c.includes("BROKEN")) say(p, "a data block that is not whole"); if (JSON.stringify(c) !== JSON.stringify(d)) say(p, `data blocks ${c.length} / ${d.length}: ${first(c.join(""), d.join(""))}`);
  if (bad === n) same++; await new Promise(r => setTimeout(r, 900));
}
log(`${same} of ${PAGES.length} pages: the same title, description, address, picture, text and data blocks as in the commit`);
for (const f of FILES) { const r = await get(f), src = git("show", `${sha}:${f}`); if (r.status !== 200) say(f, "status " + r.status); else if (r.body.trim() !== src.trim()) say(f, first(r.body, src)); else log(`the same: ${f}`); await new Promise(r => setTimeout(r, 900)); }
const no = await get("no-such-page-" + Date.now() + "/"); if (no.status !== 404) say("a page that does not exist", "status " + no.status); else log("a page that does not exist answers 404");
log(bad ? `${bad} differences` : "0 differences"); process.exit(bad ? 1 : 0);
