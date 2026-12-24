// One-off live check after the 24.12 site window (product): the live site serves what main holds. Prints PASS/FAIL lines only; no plate,
// no business number (the log is public). Run by inspect.yml with script=site-window2412.mjs on this branch.
import fs from "node:fs";
const SITE = "https://luchit.app/", bust = () => "?w2412=" + Date.now();
const get = async (p) => { const r = await fetch(SITE + p + bust(), { headers: { "cache-control": "no-cache" } }); return { ok: r.ok, status: r.status, text: await r.text() }; };
let fails = 0; const say = (ok, what) => { if (!ok) fails++; console.log((ok ? "PASS " : "FAIL ") + what); };
const home = await get("");
say(home.ok && home.text.includes("min-height:min(560px,88vh)"), "home: full-screen sheets fit a short screen (bf5c78b1)");
// the page's script is served minified as app.<hash>.js (web-build.mjs): its name is the one a local build of main e38ddc35 gives
const app = (home.text.match(/src="\/(app\.[0-9a-f]{10}\.js)"/) || [])[1];
say(app === "app.548e2bf5dd.js", `home: script ${app} = main's own build`);
const js = app ? (await get(app)).text : "";
say(js.includes("modelTitle") && js.includes('"דגם"'), "script: model titles keep the whole name (20e0fec)");
say(js.includes("KM_TYPO_YEAR") && js.includes("SVC_KM_MAX") && js.includes("הק״מ נראה גבוה מדי"), "script: km typo check and car file km limit (5956bd1)");
say(/"LAND"!==\w\[0\]\|\|"ROVER"===\w\[1\]/.test(js), "script: LAND CRUISER keeps its name (d407eb7)");
const build = (await get("build.txt")).text.trim();
const cmp = await (await fetch(`https://api.github.com/repos/ddsabag/vehicle-app/compare/ea005d1a...${build}`)).json().catch(() => ({}));
say(/^[0-9a-f]{40}$/.test(build) && ["ahead", "identical"].includes(cmp.status), `build.txt ${build.slice(0, 8)} holds the window's merge (${cmp.status})`);
const val = await get("check/value/");
say(val.ok && val.text.includes("מחירי יד שנייה של מאות גרסאות רכב"), "check/value: the calibration line (PR 151)");
const mj = await get("models.json"); let m = null; try { m = JSON.parse(mj.text); } catch {}
const repoM = JSON.parse(fs.readFileSync("models.json", "utf8"));
say(!!m && m.updated === repoM.updated && m.rows.length === repoM.rows.length, `models.json: live = main (updated ${m && m.updated})`);
const lc = m && m.rows.find((r) => r[0] === "טויוטה" && r[1] === "LAND CRUISER");
say(!!lc && lc[4] >= 100, `models.json: LAND CRUISER from ${lc ? lc[4] : "?"} thousand (was 40)`);
say(!!m && !m.rows.some((r) => r[1] === "11111"), "models.json: no model named 11111");
const ms = await get("modelstats.json"); let s = null; try { s = JSON.parse(ms.text); } catch {}
say(!!s && !!s.val && !!s.val.k, `modelstats.json: the value table is there (catalogue of ${s && s.val && s.val.u})`);
// a model page rebuilt this morning: the live copy holds the same price sentence as main's
const page = "model/land-cruiser-413/index.html";
if (fs.existsSync(page)) { const want = (fs.readFileSync(page, "utf8").match(/לגרסאות עדכניות בקטלוג: [^<(]{2,40}/) || [""])[0]; const live = await get("model/land-cruiser-413/"); say(live.ok && !!want && live.text.includes(want), `model page LAND CRUISER: "${want}" live`); }
else { const sm = fs.readFileSync("sitemap.xml", "utf8"), u = (sm.match(/https:\/\/luchit\.app\/(model\/[a-z0-9-]*cruiser[a-z0-9-]*\/)/) || [])[1];
  if (u) { const want = (fs.readFileSync(u + "index.html", "utf8").match(/החל מ-[^<]{2,40}/) || [""])[0]; const live = await get(u); say(live.ok && (!want || live.text.includes(want)), `model page ${u}: "${want}" live`); }
  else console.log("SKIP no LAND CRUISER model page in the sitemap"); }
// in a real browser: the comparison's model search on a phone held sideways, and the budget search
const { chromium } = await import("playwright");
const b = await chromium.launch(), pg = await b.newPage({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true, locale: "he-IL" });
await pg.goto(SITE + bust(), { waitUntil: "domcontentloaded" }); await pg.waitForFunction(() => typeof window.appAction === "function", null, { timeout: 20000 });
await pg.evaluate(() => window.appAction("compare")); await pg.waitForTimeout(800);
const top = await pg.evaluate(() => { const s = document.querySelector("#compareSheet .sheet-in"); return s ? Math.round(s.getBoundingClientRect().top) : null; });
say(top !== null && top >= 0, `compare sheet at 844x390: top at ${top} px`);
await pg.fill("#mq", "SUV עד 130 אלף"); await pg.evaluate(() => document.querySelector("#mf").requestSubmit()); await pg.waitForTimeout(1500);
const head = await pg.evaluate(() => { const e = document.querySelector("#mres"); return e ? e.innerText.split("\n")[0].trim().slice(0, 60) : ""; });
say(/דגמים|דגם/.test(head), `budget search "SUV עד 130 אלף": ${head}`);
await b.close();
console.log(fails ? `${fails} FAILED` : "ALL PASSED"); process.exit(fails ? 1 : 0);
