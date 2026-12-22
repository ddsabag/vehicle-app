// One-off live check after the release of data/tech-second-ask (22.12.2026): the published page script asks the technical register once
// more when it answers empty for a car made since 2017 (limit 101, past the cached answer), and reports dataset_empty_tech when that second
// ask found rows. Files only: it opens no car and prints no plate. Run: inspect.yml, script=live-techask-check.mjs.
const SITE = (process.env.SITE || "https://luchit.app/").replace(/\/?$/, "/");
let bad = 0;
const check = (ok, what) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) bad++; };
const get = async p => { const r = await fetch(SITE + p + "?rc=" + Date.now(), { headers: { "cache-control": "no-cache" } }); return { s: r.status, t: r.ok ? await r.text() : "" }; };
const home = await get("");
check(home.s === 200, `/: HTTP ${home.s}`);
const src = (home.t.match(/<script src="\/(app\.[0-9a-f]+\.js)"/) || [])[1], js = src ? await get(src) : { s: 0, t: "" };
check(!!src && js.s === 200, `/: the page script answers (${src || "no app.<hash>.js"}, HTTP ${js.s})`);
check(/["']dataset_empty_tech["']/.test(js.t), "/: the script reports a second ask that found rows (dataset_empty_tech)");
check(/shnat_yitzur\)\s*>=\s*2017|2017\s*<=\s*[\w$]+\(\([^)]*\)\.shnat_yitzur\)/.test(js.t), "/: the second ask is only for a car made since 2017");
check(/\{mispar_rechev:[\w$]+\},101,/.test(js.t), "/: the second ask passes the cached answer (limit 101)");
console.log(bad ? `${bad} failed` : "all passed");
process.exit(bad ? 1 : 0);
