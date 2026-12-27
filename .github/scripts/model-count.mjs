// Every model page against counts that do not go the page's own way, once a month, right after the pages were built (magazine.yml, the monthly part).
// Why: until 25.12.2026 52 of the 202 pages left out versions of their own model, and the cars off the road missed a third of the cancelled cars. Every check of
// the time was green, because it read the registers the way the pages do. The ministry's own count had been there all along and nobody looked.
//   on    the cars on the road, against the ministry's own count of each type number (COUNTS), joined to names through its list of types (TYPES)
//   gone  the cars off the road for good, by the NAME of the maker (the pages go by the maker's code)
//   type  the same by the type number: every car of a type most of whose cars carry one of the page's names, whatever name it carries itself
// Both count private and commercial cars alone, by the kind of the vehicle (isCar in model-versions.mjs): the registers of struck-off vehicles hold taxis and trucks too
// It speaks when a page is more than 1% off and that gap grew by more than 1% since last month, and when a name of 50 cars or more is on no page and was not there
// last month. A gap that stands as it was is not told again (the Impreza is 1.3% off, and 24 pages are more than 1% off by the type number, for reasons that were
// read one by one on 25.12.2026). Last month's gaps and names are kept in the state file, which goes into the repository with the pages. Names and counts of
// models only: no plate is read.
//   node .github/scripts/model-count.mjs <names file of pages.mjs (MODEL_NAMES)> <state file> [<file for the message>]
//   node .github/scripts/model-count.mjs --selftest
import fs from "node:fs";
import {brandLabel, makeOf} from "./brands.mjs";
import {isCar} from "./model-versions.mjs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, FIRST = 2000;
const TYPES = "142afde2-6228-49f9-8a29-9b6c3a0cbe40", COUNTS = "5e87a7a1-2f6f-41c1-8aec-7216d52a6cf6";
const GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
export const NEAR = 1, FEW = 10, NAME_MIN = 50;   // percent; a difference of this many cars is never told; cars of a name, on the road and off it
// a brand whose cars the old registers file under another maker's name
const ALSO = {"מרוטי סוזוקי": ["סוזוקי"], "ג'יפ": ["קרייזלר"], "סיאט": ["קופרה"]};
const up = v => String(v ?? "").trim().toUpperCase(), cdOf = x => String(Number(String(x ?? "").trim()) || "");
const add = (m, k, n) => m.set(k, (m.get(k) || 0) + n);

async function call(p, tries = 8) {
  for (let i = 1; i <= tries; i++) {
    try { const j = await (await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 3000 * i));
  }
  throw new Error("no answer " + JSON.stringify(p).slice(0, 90));
}
// every row of a register. A short page is its end only when no row lies past it, and an empty register is a failed read
async function all(read, id, fields, f) {
  let n = 0;
  for (;;) {
    const r = (await read({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length;
    if (r.length < PAGE && !(await read({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) break;
  }
  if (!n) throw new Error("no rows in " + id);
  return n;
}

// pages: [{slug, label, cds, names, y: {year: [on the road, off the road]}}]; keys: the names of modelstats.json ("code|NAME"), which the pages are made of
export async function count(pages, keys, read = call) {
  const own = new Map(), byMaker = new Map(), page = {}, labels = new Map();   // "code|NAME" -> slug; "brand|NAME" -> slug
  for (const p of pages) {
    const cds = p.cds.map(String), names = p.names.map(up);
    page[p.slug] = {on: 0, off: 0, years: p.y, by: {on: 0, gone: 0, type: 0}};
    for (const [n, c] of Object.values(p.y)) { page[p.slug].on += n; page[p.slug].off += c; }
    for (const c of cds) for (const n of names) own.set(c + "|" + n, p.slug);
    for (const l of [p.label, ...(ALSO[p.label] || [])]) for (const n of names) byMaker.set(l + "|" + n, p.slug);
  }
  const kept = new Set(keys);
  // 1. on the road
  const nameOf = new Map(), type = x => [x.tozeret_cd, x.degem_cd, up(x.sug_degem), x.shnat_yitzur].join("|"), named = new Map();
  await all(read, TYPES, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kinuy_mishari", x => nameOf.set(type(x), cdOf(x.tozeret_cd) + "|" + up(x.kinuy_mishari)));
  let lost = 0, total = 0;
  await all(read, COUNTS, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mispar_rechavim_pailim,mispar_rechavim_le_pailim", x => {
    if (!(Number(x.shnat_yitzur) >= FIRST)) return;
    const k = nameOf.get(type(x)), a = Number(x.mispar_rechavim_pailim) || 0; total += a; if (!k) { lost += a; return; }
    add(named, k, a + (Number(x.mispar_rechavim_le_pailim) || 0));
    if (own.has(k) && kept.has(k)) page[own.get(k)].by.on += a;
  });
  if (lost > total * .01) throw new Error(`${lost} of ${total} cars are of types that the ministry's list does not name`);
  // 2. off the road, both ways in one read
  const label = nm => { if (!labels.has(nm)) { let l = ""; try { l = brandLabel(makeOf(nm.replace(/-/g, " "))); } catch {} labels.set(nm, l); } return labels.get(nm); };   // the old registers write a maker and its country with a hyphen
  const types = new Map();   // "code|type number" -> name -> cars
  for (const id of GONE) await all(read, id, "tozeret_cd,tozeret_nm,kinuy_mishari,degem_nm,shnat_yitzur,sug_rechev_cd,mishkal_kolel", x => {
    if (!isCar(x.sug_rechev_cd, x.mishkal_kolel)) return;
    const y = Number(x.shnat_yitzur), n = up(x.kinuy_mishari), s = byMaker.get(label(String(x.tozeret_nm || "").trim()) + "|" + n); if (!(y >= FIRST)) return;
    if (s && page[s].years[y]) page[s].by.gone++;
    if (up(x.degem_nm)) { const t = cdOf(x.tozeret_cd) + "|" + up(x.degem_nm); add(types.get(t) || types.set(t, new Map()).get(t), n, 1); }
  });
  for (const [t, m] of types) {
    const cd = t.slice(0, t.indexOf("|")), per = new Map(); let sum = 0; for (const [n, c] of m) { add(per, own.get(cd + "|" + n) || "", c); sum += c; }
    const [best] = [...per].sort((a, b) => b[1] - a[1])[0]; if (best) page[best].by.type += sum;
  }
  const off = (has, was) => Math.abs(has - was) <= FEW ? 0 : was ? Math.round((has - was) / was * 1000) / 10 : 100;
  const gaps = Object.fromEntries(Object.entries(page).map(([s, p]) => [s, [off(p.by.on, p.on), off(p.by.gone, p.off), off(p.by.type, p.off)]]));
  // names on no page, with the page whose model they seem to be: the same maker's code and the same first word, or the name with its spaces and signs taken out
  const flat = s => s.replace(/[^\p{L}\p{N}]+/gu, "").replace(/0/g, "O"), near = k => {
    const i = k.indexOf("|"), cd = k.slice(0, i), n = flat(k.slice(i + 1));
    const hit = pages.filter(p => p.cds.map(String).includes(cd)).flatMap(p => p.names.map(x => [p.slug, flat(up(x))])).filter(([, x]) => x.length > 1 && (n.startsWith(x) || x.startsWith(n) && n.length > 2)).sort((a, b) => b[1].length - a[1].length)[0];
    return hit ? hit[0] : ""; };
  const names = [...named].filter(([k, c]) => c >= NAME_MIN && !own.has(k) && !k.endsWith("|")).map(([k, c]) => [k, c, near(k)]).sort((a, b) => b[1] - a[1]);
  return {gaps, names, sum: {page: Object.values(page).reduce((a, p) => [a[0] + p.on, a[1] + p.off], [0, 0]), by: Object.values(page).reduce((a, p) => [a[0] + p.by.on, a[1] + p.by.gone, a[2] + p.by.type], [0, 0, 0])}};
}

// what is worth a line: [pages], [names]. prev: the state file of last month, null on the first run (then only the names are left out: all of them would be new)
export function news(now, prev) {
  const far = Object.entries(now.gaps).map(([s, g]) => [s, g.map((d, i) => Math.abs(d) > NEAR && Math.abs(d) - Math.abs(((prev && prev.gaps[s]) || [0, 0, 0])[i]) > NEAR ? d : null)]).filter(([, g]) => g.some(d => d !== null));
  const known = prev ? new Set(prev.names) : null;
  return {pages: far, names: known ? now.names.filter(([k]) => !known.has(k)) : []};
}
const WAY = ["על הכביש, מול הספירה של המשרד", "ירדו מהכביש, לפי שם היצרן", "ירדו מהכביש, לפי מספר הדגם"];
export function message(n, month) {
  const out = [`ספירת דפי הדגמים מול משרד התחבורה, ${month.slice(5)}.${month.slice(0, 4)}`];
  for (const [s, g] of n.pages.slice(0, 8)) out.push(`• ${s}: ` + g.map((d, i) => d === null ? "" : `${d > 0 ? "+" : ""}${d}% (${WAY[i]})`).filter(Boolean).join(", "));
  if (n.pages.length > 8) out.push(`ועוד ${n.pages.length - 8} דפים, ביומן ההרצה`);
  const like = n.names.filter(x => x[2]), rest = n.names.filter(x => !x[2]);
  if (like.length) out.push("שמות חדשים שלא נספרים, ונראים כגרסה של דגם שיש לו דף: " + like.slice(0, 10).map(([k, c, s]) => `${k} (${c}, ${s})`).join("; ") + (like.length > 10 ? ` ועוד ${like.length - 10}` : ""));
  if (rest.length) out.push("שמות חדשים בלי דף: " + rest.slice(0, 10).map(([k, c]) => `${k} (${c})`).join("; ") + (rest.length > 10 ? ` ועוד ${rest.length - 10}` : ""));
  return out.join("\n");
}

async function selftest() {
  let bad = 0; const ok = (c, m) => { if (!c) { bad++; console.log("FAIL " + m); } };
  const pages = [{slug: "corolla-413", label: "טויוטה", cds: ["413"], names: ["COROLLA", "COROLLA HSD"], y: {2010: [1000, 200], 2015: [1000, 100]}}, {slug: "alto-322", label: "מרוטי סוזוקי", cds: ["322"], names: ["ALTO"], y: {2010: [300, 100]}}];
  const keys = ["413|COROLLA", "413|COROLLA HSD", "322|ALTO"], T = (cd, d, n, y) => ({tozeret_cd: cd, degem_cd: d, sug_degem: "P", shnat_yitzur: y, kinuy_mishari: n});
  const C = (cd, d, y, a, b) => ({tozeret_cd: cd, degem_cd: d, sug_degem: "P", shnat_yitzur: y, mispar_rechavim_pailim: a, mispar_rechavim_le_pailim: b});
  const X = (n, cd, nm, name, t, y, kind = 112) => Array.from({length: n}, () => ({tozeret_cd: cd, tozeret_nm: nm, kinuy_mishari: name, degem_nm: t, shnat_yitzur: y, sug_rechev_cd: kind, mishkal_kolel: 1700}));
  const set = (on = 900, more = []) => ({
    [TYPES]: [T(413, 1, "Corolla ", 2010), T(413, 2, "COROLLA HSD", 2015), T(322, 9, "ALTO", 2010), T(413, 7, "COROLLA CROSS", 2024), T(413, 8, "C0ROLLA GT", 2020), T(413, 6, "YARIS", 1998), T(500, 1, "NEW ONE", 2026)],
    [COUNTS]: [C(413, 1, 2010, 1000, 5), C(413, 2, 2015, on, 5), C(322, 9, 2010, 300, 5), C(413, 7, 2024, 4000, 0), C(413, 8, 2020, 30, 25), C(413, 6, 1998, 900, 0), C(500, 1, 2026, 40, 5), ...more],
    [GONE[0]]: X(100, 413, "טויוטה יפן", "COROLLA", "ZRE1", 2015).concat(X(40, 413, "טויוטה יפן", "", "ZRE1", 2015), X(500, 413, "טויוטה יפן", "COROLLA", "ZRE1", 2015, 121)), [GONE[1]]: X(200, "0413", "טויוטה-יפן", "COROLLA", "ZRE1", "2010"), [GONE[2]]: X(100, "0322", "סוזוקי-הודו", "ALTO", "LXI", "2010")});
  const reader = d => async p => { const r = d[p.resource_id]; if (!r) throw new Error("unknown " + p.resource_id); return {records: r.slice(Number(p.offset), Number(p.offset) + Number(p.limit))}; };
  const a = await count(pages, keys, reader(set(1000)));
  ok(JSON.stringify(a.gaps["corolla-413"]) === "[0,0,13.3]", "a page that agrees on the road and by the maker's name (its struck-off taxis are no cars of it), and cars with no name on its own type: " + JSON.stringify(a.gaps["corolla-413"]));
  ok(JSON.stringify(a.gaps["alto-322"]) === "[0,0,0]", "a brand that the old register files under another maker's name, with zeros in front of its code: " + JSON.stringify(a.gaps["alto-322"]));
  ok(a.names.map(x => x[0]).join() === "413|COROLLA CROSS,413|C0ROLLA GT", "names of 50 cars, on the road and off it, of model years from 2000: " + a.names.map(x => x[0]).join());
  ok(a.names.every(x => x[2] === "corolla-413"), "a name that looks like a version of a page's model, a zero for the letter O too");
  const first = {gaps: a.gaps, names: a.names.map(x => x[0])};
  ok(news(a, null).pages.length === 1 && !news(a, null).names.length, "the first run tells the pages and no names");
  ok(!news(a, first).pages.length && !news(a, first).names.length, "a month in which nothing moved says nothing, also with a page that is far off as it was");
  const b = await count(pages, keys, reader(set(960, [C(500, 1, 2026, 30, 0)]))), n = news(b, first);
  ok(n.pages.length === 1 && n.pages[0][1][0] === -2 && n.pages[0][1][2] === null, "a page that moved away by more than 1% is told, and only the way that moved: " + JSON.stringify(n.pages));
  ok(n.names.map(x => x[0]).join() === "500|NEW ONE", "a name that reached 50 cars this month: " + n.names.map(x => x[0]).join());
  const c = await count(pages, keys, reader(set(990))); ok(c.gaps["corolla-413"][0] === 0 && !news(c, first).pages.length, "ten cars are never told");
  const m = message(n, "2027-02"); ok(m.includes("02.2027") && m.includes("corolla-413: -2% (על הכביש") && m.includes("500|NEW ONE (75)"), "the message: " + m);
  let threw = ""; const d = set(1000); d[GONE[1]] = []; try { await count(pages, keys, reader(d)); } catch (e) { threw = e.message; } ok(/no rows/.test(threw), "an empty register is a failed read, never a count of zero");
  threw = ""; const e = set(1000); e[TYPES] = e[TYPES].slice(2); try { await count(pages, keys, reader(e)); } catch (x) { threw = x.message; } ok(/does not name/.test(threw), "types that the list does not name stop the count");
  console.log(bad ? `${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
}

if (process.argv[1] && process.argv[1].endsWith("model-count.mjs")) {
  if (process.argv.includes("--selftest")) await selftest();
  else {
    const [namesFile, stateFile, msgFile] = process.argv.slice(2); if (!stateFile) { console.error("usage: model-count.mjs <names file> <state file> [<message file>]"); process.exit(2); }
    const T0 = Date.now(), {pages} = JSON.parse(fs.readFileSync(namesFile, "utf8")), keys = Object.keys(JSON.parse(fs.readFileSync("modelstats.json", "utf8")).m);
    let prev = null; try { prev = JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch (e) { if (fs.existsSync(stateFile)) throw e; }
    const now = await count(pages, keys), n = news(now, prev), month = new Date().toISOString().slice(0, 7);
    console.log(`${pages.length} pages: on the road ${now.sum.page[0]}, the ministry ${now.sum.by[0]}; off the road ${now.sum.page[1]}, by the maker's name ${now.sum.by[1]}, by the type number ${now.sum.by[2]}; ${Math.round((Date.now() - T0) / 1000)} s`);
    for (const [i, w] of ["on", "gone", "type"].entries()) { const far = Object.entries(now.gaps).filter(([, g]) => Math.abs(g[i]) > NEAR).sort((a, b) => Math.abs(b[1][i]) - Math.abs(a[1][i])); console.log(`${w}: ${pages.length - far.length} of ${pages.length} within ${NEAR}%` + (far.length ? "; " + far.map(([s, g]) => `${s} ${g[i]}%`).join(", ") : "")); }
    console.log(`names of ${NAME_MIN} cars or more on no page: ${now.names.length}` + (prev ? `, new since ${prev.month}: ${n.names.map(([k, c, s]) => `${k} ${c}${s ? " (" + s + ")" : ""}`).join("; ") || "none"}` : ", the first run"));
    fs.writeFileSync(stateFile, JSON.stringify({month, gaps: Object.fromEntries(Object.entries(now.gaps).filter(([, g]) => g.some(d => d)).sort()), names: now.names.map(x => x[0]).sort()}, null, 0).replace(/("gaps":\{|"names":\[)/g, "$1\n").replace(/\],"/g, '],\n"') + "\n");
    if (msgFile && (n.pages.length || n.names.length)) fs.writeFileSync(msgFile, message(n, month));
  }
}
