// The recalls that are new to us, each with the cars it may include: what the phone's alert on a new recall of a saved car's model reads (catalog.yml, once
// a day, after recall-health.mjs, which mends the recall files). The file is public and holds no car: model codes, production years and the recall's own words.
//
//   new-recalls.json        {u, first, items: [{id, ids, d, s, t, b, k}]}, newest first
//     id   the number that stands for the defect and never changes while the item is in the file; ids: every batch of it (one text and one build range)
//     d    our own first day of it: the ministry's list gives the year alone
//     s    the system it is about ("" where the ministry writes "אחר"), t its description, both in the page's words
//     b    the start of the build range (YYYY-MM-DD or YYYY). A car that was on the road before it cannot be in the recall (afterRoad in index.html)
//     k    {"<maker code>|<P or M>": {"<production year>": [model codes]}}: only the cars of which the page itself says "of your year" (fits === true). {} = no
//          model of the catalogue (a truck, a two-wheeler, a personal import)
//   new-recalls-state.json  {u, first, seen: [every RECALL_ID seen]}, for this script alone
//
// What counts as new: a RECALL_ID that was not in the list before, of a recall opened this year (or last year, until the end of March). An older one that
// joins the list late is written down as seen and told to nobody. The first run writes down everything and calls nothing new.
// An item stays KEEP_DAYS days after its last batch, and its cars are matched again every day: a model code that joins the register gets the recall too,
// and a recall the ministry took back leaves the file.
// The brake: a day with far more new recalls than usual (BRAKE_IDS), or that reaches far more cars (BRAKE_CARS), changes nothing: the phones keep the file of
// the day before, and a line goes to the morning message. After a look the job is run by hand with NEW_RECALLS=tell (they are real) or =hold (write them
// down as seen, tell nobody). Measured on the recalls of 2026: ten new ones at most in one day, and 2.0% of the cars on the road; 2.2% in the busiest week.
//   OUT   the catalogue directory (default out)      PREV  the two files of the day before, a directory (tests; default: the catalog-data branch)
//   DAY   the day, for tests                         ROOT  where index.html is (default .)
import fs from "node:fs";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {appRecalls} from "./app-matcher.mjs";
import {msg, heError} from "./tg-text.mjs";
export const KEEP_DAYS = 30, BRAKE_IDS = 40, BRAKE_CARS = .08;
const FILE = "new-recalls.json", STATE = "new-recalls-state.json";
const days = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), read = f => JSON.parse(fs.readFileSync(f, "utf8"));

/* every version of the catalogue that one maker code holds, as the page gets it from the same files */
function* versions(OUT, cd){
  const idx = read(`${OUT}/c/${cd}.json`), fixed = {tozeret_cd: idx.cd, tozeret_nm: idx.n, tozeret_eretz_nm: idx.eretz, tozar: idx.tozar};
  for (const f of new Set(Object.values(idx.models).map(m => m[0]))) for (const a of read(`${OUT}/c/${cd}/${f}.json`).rows) {
    const w = {...fixed}; idx.cols.forEach((c, i) => { w[c] = a[i]; });
    yield {w, v: {...fixed, tozeret_cd: Number(cd), kinuy_mishari: w.kinuy_mishari, degem_nm: w.degem_nm, degem_cd: w.degem_cd, shnat_yitzur: w.shnat_yitzur, sug_degem: w.sug_degem, sug_delek_nm: w.delek_nm, ramat_gimur: w.ramat_gimur}};
  }
}

const versionsOf = x => Object.values(x.k).reduce((n, g) => Object.values(g).reduce((a, m) => a + m.length, n), 0);

/* prev: {file, state} of the day before, or null on the first run; answer: "" | "tell" | "hold" */
export function build({OUT, prev, day, app, answer = "", log = () => {}}){
  const meta = read(`${OUT}/meta.json`), makers = new Map();   // maker code -> its recall file; rows and x, as the page reads them
  for (const cd of meta.rec || []) { const j = read(`${OUT}/r/${cd}.json`); makers.set(cd, {l: j.l || null, rows: j.x ? j.rows.concat(j.x) : j.rows}); }
  const row = new Map(); for (const m of makers.values()) for (const r of m.rows) if (!row.has(Number(r.RECALL_ID))) row.set(Number(r.RECALL_ID), r);
  if (!row.size) throw new Error("the catalogue holds no recall at all");
  if (!prev) { log(`first run: ${row.size} recalls written down, none called new`); return {file: {u: day, first: day, items: []}, state: {u: day, first: day, seen: [...row.keys()].sort((a, b) => a - b)}}; }
  const seen = new Set(prev.state.seen), y = Number(day.slice(0, 4)) - (day.slice(5) < "04-01" ? 1 : 0);
  const came = [...row.keys()].filter(id => !seen.has(id)).sort((a, b) => a - b), late = came.filter(id => Number(row.get(id).SHNAT_RECALL) < y);
  const fresh = answer === "hold" ? [] : came.filter(id => !late.includes(id));
  if (late.length) log(`older recalls that joined the list late, told to nobody: ${late.join(", ")}`);
  if (answer === "hold" && came.length) log(`written down as seen by hand, told to nobody: ${came.length}`);
  // the items of the day before that are still in the window; a list that lost many of its rows (half a load) takes nothing out of the file
  const whole = [...seen].filter(id => row.has(id)).length >= seen.size * .95;
  const items = prev.file.items.map(x => ({id: x.id, d: x.d, last: x.last || x.d, ids: x.ids.filter(id => row.has(id) || !whole), old: x})).filter(x => x.ids.length && days(x.last, day) <= KEEP_DAYS);
  const keyOf = x => { const r = row.get(x.ids.find(id => row.has(id))); return r ? app.recallKey(r) : null; }, byKey = new Map(items.map(x => [keyOf(x), x]));
  for (const id of fresh) {
    const k = app.recallKey(row.get(id)); let x = byKey.get(k);
    if (!x) { x = {id, d: day, ids: []}; items.push(x); byKey.set(k, x); }
    x.ids.push(id); x.last = day;
  }
  // the cars: the page's own answer, on every version of every maker code that holds one of these recalls
  const of = new Map(); for (const x of items) for (const id of x.ids) of.set(id, x);
  const cars = new Map(items.map(x => [x, {k: new Map(), n: 0}])), today = new Set(fresh); let road = 0, reached = 0;
  for (const [cd, m] of makers) {
    if (!m.rows.some(r => of.has(Number(r.RECALL_ID)))) continue;
    const memo = new Map();
    for (const {v, w} of versions(OUT, cd)) {
      const same = [v.kinuy_mishari, v.degem_nm, v.shnat_yitzur, w.technologiat_hanaa_nm, w.delek_nm, w.merkav, w.ramat_gimur, w.nefah_manoa].join("|");
      if (!memo.has(same)) memo.set(same, app.recallsOf(m.rows, m.l, v, meta, w).filter(r => r.fits === true && of.has(Number(r.RECALL_ID))).map(r => Number(r.RECALL_ID)));
      const ids = memo.get(same); if (!ids.length) continue;
      const n = Number(w.mispar_rechavim_pailim) || 0; if (ids.some(id => today.has(id))) reached += n;
      for (const x of new Set(ids.map(id => of.get(id)))) { const c = cars.get(x), k = `${Number(cd)}|${String(v.sug_degem || "P").trim().toUpperCase()}`, y = Number(v.shnat_yitzur), g = c.k.get(k) || new Map(); c.n += n; c.k.set(k, g.set(y, (g.get(y) || new Set()).add(Number(v.degem_cd)))); }
    }
  }
  if (reached) for (const cd of Object.keys(meta.makers)) if (fs.existsSync(`${OUT}/c/${cd}.json`)) for (const {w} of versions(OUT, cd)) road += Number(w.mispar_rechavim_pailim) || 0;
  log(`${came.length} recalls are new to the list, ${fresh.length} of them told; they may include ${reached} cars on the road${road ? ` (${(100 * reached / road).toFixed(1)}%)` : ""}`);
  if (answer !== "tell" && (fresh.length > BRAKE_IDS || reached > road * BRAKE_CARS)) return {file: prev.file, state: prev.state, brake: {n: fresh.length, reached, road, ids: fresh}};
  const out = items.map(x => {
    const r = row.get(x.ids.find(id => row.has(id))), c = cars.get(x); if (!r) return x.old;   // half a load: as it stood the day before
    const s = String(r.SUG_TAKALA || "").replace(/\s+/g, " ").trim();
    return {id: x.id, ids: x.ids, d: x.d, ...(x.last !== x.d ? {last: x.last} : {}), s: s === "אחר" ? "" : app.sysWord(s), t: app.recText(r.TEUR_TAKALA), b: r.BUILD_BEGIN_A || "",
      k: Object.fromEntries([...c.k].sort(([a], [b]) => a < b ? -1 : 1).map(([k, g]) => [k, Object.fromEntries([...g].map(([y, m]) => [y, [...m].sort((a, b) => a - b)]))]))};
  }).sort((a, b) => b.d < a.d ? -1 : b.d > a.d ? 1 : b.id - a.id);
  for (const x of out) if (x.d === day || x.last === day) log(`  ${x.id}${x.ids.length > 1 ? ` (${x.ids.length} batches)` : ""} ${versionsOf(x)} versions, ${(cars.get(of.get(x.ids[0])) || {n: 0}).n} cars: ${String((row.get(x.ids[0]) || {}).DEGEM || "").trim().slice(0, 60)}`);
  return {file: {u: day, first: prev.file.first, items: out}, state: {u: day, first: prev.state.first, seen: [...new Set([...seen, ...row.keys()])].sort((a, b) => a - b)}};
}

/* the two files of the day before: out of the branch the catalogue is published on. No such file there = the first run. A branch that cannot be read is an
   error, never a first run: the catalogue goes back to that same branch, whole, and what is stored there would be gone */
function before(){
  const two = f => { const a = f(FILE), b = f(STATE); return a && b ? {file: JSON.parse(a), state: JSON.parse(b)} : null; };
  if (process.env.PREV) return two(f => { const p = path.join(process.env.PREV, f); return fs.existsSync(p) ? fs.readFileSync(p, "utf8") : null; });
  const git = (...a) => execFileSync("git", a, {encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"]});
  for (let i = 1; ; i++) try { git("fetch", "-q", "--depth=1", "origin", "refs/heads/catalog-data"); break; } catch (e) {
    if (i === 4) throw Object.assign(new Error("the branch catalog-data could not be read: " + String(e.stderr || e.message).trim().slice(0, 200)), {branch: true});
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, i * 5000);
  }
  const names = new Set(git("ls-tree", "--name-only", "FETCH_HEAD").split("\n")); return two(f => names.has(f) ? git("show", `FETCH_HEAD:${f}`) : null);
}

async function main(){
  const OUT = process.env.OUT || "out", day = process.env.DAY || new Date().toISOString().slice(0, 10), alertFile = `${OUT}/new-recalls-alert.txt`;
  let prev = null;
  try {
    prev = before();
    const r = build({OUT, prev, day, app: appRecalls(path.join(process.env.ROOT || ".", "index.html")), answer: process.env.NEW_RECALLS || "", log: console.log});
    fs.writeFileSync(`${OUT}/${FILE}`, JSON.stringify(r.file)); fs.writeFileSync(`${OUT}/${STATE}`, JSON.stringify(r.state));
    console.log(`${FILE}: ${r.file.items.length} recalls, ${fs.statSync(`${OUT}/${FILE}`).size} bytes`);
    if (!r.brake && process.env.GITHUB_TOKEN && process.env.DRY_RUN !== "1") try { const n = await (await import("./alert.mjs")).resolve(["newrec"]); if (n) console.log(`closed ${n} alert(s)`); } catch { /* the morning ledger still lists it */ }
    if (r.brake) {
      console.log("THE BRAKE: nothing was called new today");
      fs.writeFileSync(alertFile, msg({kind: "today", area: "data", title: `${r.brake.n} ריקולים חדשים ביום אחד, והטלפונים לא קיבלו אף אחד`,
        text: `ביום רגיל יש עד עשרה. הם יכולים לכלול ${Math.round(100 * r.brake.reached / r.brake.road)}% מהרכבים בכביש, ולכן ההתראה «ריקול חדש לדגם» לא יצאה. הדף של הרכב מציג אותם כרגיל.`,
        what: "כלום. זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\".", raw: `new: ${r.brake.ids.slice(0, 30).join(", ")}`}));
    }
  } catch (e) {   // never blocks the catalogue. The file of the day before stays, and what is new today is found again tomorrow
    console.log("new recalls FAILED: " + (e && e.stack || e));
    if (prev) { fs.writeFileSync(`${OUT}/${FILE}`, JSON.stringify(prev.file)); fs.writeFileSync(`${OUT}/${STATE}`, JSON.stringify(prev.state)); }
    fs.writeFileSync(alertFile, msg({kind: "today", area: "data", title: "קובץ הריקולים החדשים לא נבנה היום", text: `${heError(String(e && e.message || e)).split("\n<blockquote")[0]} ההתראות בטלפון על ריקול חדש לדגם מחכות לבנייה הבאה, ושאר הקטלוג פורסם כרגיל.`,
      what: "כלום. אם זה חוזר, זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\".", raw: String(e && e.stack || e)}));
    if (e && e.branch) process.exitCode = 1;   // the job stops here, red: the branch is not written over by a catalogue without these two files, and the backup clock's run tries again
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  if (process.argv.includes("--selftest")) import("./new-recalls-test.mjs").then(m => m.run()); else main();   // not awaited here: the test imports this file
}
