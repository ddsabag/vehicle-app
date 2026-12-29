// Data-correctness audit of what a user sees for a plate (runs on GitHub: data.gov.il is not reachable from the dev container).
// QUERIES: "mode=discover" prints dataset fields and value lists; otherwise "seed=7;n=100;rare=15[;only=c004,c010][;regs=moto|heavy]" samples plates
// inside the runner, opens each one in the checkout's index.html like a user, and compares what is rendered with the raw ministry rows.
// Plates, VINs and owner details are never printed: cars are case ids (c001...), plates are masked (first 2 + last 2 digits).
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const OPTS = Object.fromEntries(String(process.env.QUERIES || "").split(/[;,]\s*(?=[a-z]+=)/).map(s => s.split("=")).filter(a => a[0]).map(([k, ...v]) => [k.trim(), v.join("=").trim()]));
const MODE = OPTS.mode || "audit";
const html = fs.readFileSync("index.html", "utf8");
// the page's own name rule for recalls, for one thing only: what it may count beyond the names this check can read
const PAGE_NAMES = await import("./app-matcher.mjs").then(m => m.appMatcher("index.html")).catch(e => { console.log(`NOTE the page's recall names could not be read: ${String(e.message).slice(0, 80)}`); return null; });
const block = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS"));
const SETS = [...block.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"[^}]*?\}/g)].map(m => ({key: m[1], id: m[2], field: (m[0].match(/field:"([^"]+)"/) || [])[1] || "mispar_rechev", pad: /pad:true/.test(m[0]), role: (m[0].match(/role:"(\w+)"/) || [])[1], nodates: /nodates:true/.test(m[0])}));
const MODEL = Object.fromEntries([...html.slice(html.indexOf("const MODEL_SETS")).slice(0, 600).matchAll(/(\w+):\s*"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]));
const SET = k => SETS.find(s => s.key === k);
const API = "https://data.gov.il/api/3/action/";
const sleep = ms => new Promise(r => setTimeout(r, ms));
// AUDIT_LOCAL_MOCK (a module path) is only for testing the harness in a container that cannot reach data.gov.il; it is never set on the runner
const LOCAL_MOCK = process.env.AUDIT_LOCAL_MOCK ? await import(process.env.AUDIT_LOCAL_MOCK) : null;
if (LOCAL_MOCK) { const real = globalThis.fetch; globalThis.fetch = async (u, o) => /data\.gov\.il/.test(String(u)) ? new Response(JSON.stringify(LOCAL_MOCK.answer(String(u))), {status: 200, headers: {"content-type": "application/json"}})
  : LOCAL_MOCK.rawFile && /raw\.githubusercontent\.com/.test(String(u)) ? (f => f ? new Response(f.body, {status: 200, headers: {"content-type": f.type}}) : new Response("", {status: 404}))(LOCAL_MOCK.rawFile(String(u))) : real(u, o); }
let reqN = 0, lastReq = 0, throttled = 0;
const GAP = Number(OPTS.gap || 450);   // ms between two of my requests
// data.gov.il answers 403 (and the browser sees failed requests) when one address sends more than about 80 requests a minute:
// every request to it, mine and the app's, goes into one sliding one-minute window that is kept under LIMIT
let LIMIT = Number(OPTS.limit || 58); const HITS = [];
const inWin = () => { const t = Date.now() - 60000; while (HITS.length && HITS[0] < t) HITS.shift(); return HITS.length; };
async function slot(n = 1) { for (;;) { if (inWin() + n <= LIMIT || !HITS.length) return; await sleep(Math.max(250, HITS[0] + 60000 - Date.now() + 50)); } }
let coolUntil = 0; const cool = ms => { coolUntil = Math.max(coolUntil, Date.now() + ms); };
async function call(act, params, {tries = 4, quiet = false} = {}) {
  let last;
  for (let a = 0; a < tries; a++) {
    if (coolUntil > Date.now()) await sleep(coolUntil - Date.now());
    await slot(1);
    const wait = lastReq + GAP - Date.now(); if (wait > 0) await sleep(wait);
    lastReq = Date.now(); reqN++; HITS.push(lastReq);
    try {
      const r = await fetch(API + act + "?" + new URLSearchParams(params), {headers: {Accept: "application/json", "User-Agent": "luchit-data-audit/1.0"}, signal: AbortSignal.timeout(60000)});
      if (r.status === 403 || r.status === 429 || r.status >= 500) { last = new Error("HTTP " + r.status); throttled++; if (r.status !== 500) { LIMIT = Math.max(30, Math.round(LIMIT * 0.9)); cool(60000); } else await sleep(5000 * (a + 1)); continue; }
      if (!r.ok) { const e = new Error("HTTP " + r.status); e.status = r.status; throw e; }
      const j = await r.json();
      if (!j.success) throw new Error("CKAN " + JSON.stringify(j.error || {}).slice(0, 120));
      return j.result;
    } catch (e) { last = e; if (e.status && e.status < 500 && e.status !== 429) throw e; await sleep(2000 * (a + 1)); }
  }
  if (!quiet) console.log(`  ! ${act} failed: ${last && last.message}`);
  throw last;
}
const search = (id, p) => call("datastore_search", {resource_id: id, ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, typeof v === "object" ? JSON.stringify(v) : String(v)]))});
const mask = p => { p = String(p); return p.length > 4 ? p.slice(0, 2) + "x".repeat(p.length - 4) + p.slice(-2) : "xx"; };
const PRIV = /^(mispar_rechev|MISPAR_RECHEV|MISPAR RECHEV|misgeret|mispar_shilda|shilda|mispar_manoa|shem_yevuan|_id|rank)$/i;   // small importers are private people
const show = o => Object.entries(o || {}).filter(([k, v]) => !PRIV.test(k) && v !== null && String(v).trim() !== "").map(([k, v]) => `${k}=${String(v).trim().slice(0, 60)}`).join(" | ");

/* ================= discovery ================= */
if (MODE === "discover") {
  console.log("datasets in index.html:", SETS.map(s => s.key).join(","), "| model:", Object.keys(MODEL).join(","));
  for (const s of [...SETS, ...Object.entries(MODEL).map(([key, id]) => ({key: "model." + key, id}))]) {
    try {
      const r = await search(s.id, {limit: 1, offset: 1000});
      console.log(`\n## ${s.key} total=${r.total}\nfields: ${r.fields.map(f => f.id + ":" + f.type).join(", ")}\nsample: ${show(r.records[0])}`);
    } catch (e) {
      console.log(`\n## ${s.key} (${s.id}) ERROR ${e.message}`);
      try { const rs = await call("resource_show", {id: s.id}, {tries: 1}); console.log(`  resource_show: name=${rs.name} datastore_active=${rs.datastore_active} package=${rs.package_id} modified=${rs.last_modified || rs.metadata_modified}`); } catch (e2) { console.log("  resource_show: " + e2.message); }
    }
  }
  const distinct = async (key, id, f) => {
    try {
      const r = await search(id, {fields: f, distinct: "true", limit: 400});
      const vals = r.records.map(x => x[f]);
      console.log(`\n## distinct ${key}.${f}: ${vals.length}`);
      if (vals.length <= 60) for (const v of vals) { let t = "?"; try { t = (await search(id, {filters: {[f]: v}, limit: 0})).total; } catch {} console.log(`  ${JSON.stringify(v)}\t${t}`); }
      else console.log("  " + vals.map(v => JSON.stringify(v)).join(" "));
    } catch (e) { console.log(`distinct ${key}.${f}: ${e.message}`); }
  };
  await distinct("active", SET("active").id, "baalut");
  await distinct("active", SET("active").id, "sug_delek_nm");
  await distinct("owners", SET("owners").id, "baalut");
  await distinct("tech", SET("tech").id, "mkoriut_nm");
  await distinct("active", SET("active").id, "tozeret_nm");
  await distinct("recalls", MODEL.recalls, "TOZAR_TEUR");
  await distinct("wltp", MODEL.wltp, "technologiat_hanaa_nm");
  for (const q of ["ביטול סופי", "תג נכה", "ירדו מהכביש", "רכב לא פעיל"]) {
    try { const r = await call("package_search", {q, rows: "15"}); console.log(`\n# package_search "${q}": ${r.count}`); for (const p of r.results) console.log(`- ${p.title} | ${p.resources.filter(x => x.datastore_active).map(x => x.id + ":" + x.name).slice(0, 4).join("; ")}`); }
    catch (e) { console.log(`package_search ${q}: ${e.message}`); }
  }
  console.log(`\nrequests: ${reqN}`);
  process.exit(0);
}

/* ================= audit ================= */
process.env.TZ = "Asia/Jerusalem";
const T0 = Date.now(), BUDGET = Number(OPTS.minutes || 52) * 60000;
const optNum = (k, d) => OPTS[k] === undefined || OPTS[k] === "" ? d : Number(OPTS[k]);   // n=0 means none, not the default
const SEED = String(OPTS.seed || "7"), NACT = optNum("n", 100), NRARE = optNum("rare", 15);
const ONLY = OPTS.only ? new Set(OPTS.only.split(/[ |+,]/).filter(Boolean)) : null;
const SUBC = String.fromCharCode(26);   // U+001A: a letter the register could not read (25.12.2026: the slash of a tyre size in 1 car of 1,700, and in seven recalls)
const E = v => v === null || v === undefined || String(v).split(SUBC).join("").split("").every(x => " \t\r\n+./\\%-".includes(x)) || String(v).trim().startsWith("0000-00-00");   // a sign alone ("+", ".", "/") is what a clerk typed where the car has no code
// the register inactive2 cuts every maker's name after five letters ("מיצוב", "סאן י"; 1.44 million cars off the licence, 25.12.2026): the page has to give the whole name
const CUT_MAKERS = ["סובארו", "פולקסווגן", "פיאג'ו", "סאן יאנג", "מיצובישי", "סיטרואן", "קואנג יאנג", "שברולט", "סוזוקי", "דייהטסו", "ג'י.אמ.סי", "טויוטה", "ב מ וו", "אוטוביאנקי", "אוסטין", "איסוזו", "יונדאי", "אלפא רומיאו",
  "קוואסאקי", "ווקסהול", "פונטיאק", "קרייזלר", "טריאומף", "לנצ'יה", "אפריליה", "ביואיק", "לנדרובר", "קאדילאק"];
const uncut = t => CUT_MAKERS.find(m => m.slice(0, 5).trim() === String(t || "").trim()) || "";
const N = v => Number(String(v).replace(/,/g, "").trim());
const isN = v => !E(v) && !isNaN(N(v));
const dig = s => String(s || "").replace(/[^\d]/g, "");
const nrm = s => String(s || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
const sp = s => String(s || "").replace(/\s+/g, " ").trim();
function fnv(s) { let h = 0x811c9dc5; for (const c of String(s)) { h ^= c.codePointAt(0); h = Math.imul(h, 0x01000193) >>> 0; } return h >>> 0; }
const pickOf = (label, n) => n > 0 ? fnv(SEED + "|" + label) % n : 0;
/* What a register writes wrongly, as it should be shown (24.12.2026, read on 20,000 real cars): my own reading, beside the page's tidy, coName and recText */
const unkR = x => /^\s*לא ידוע/.test(String(x ?? ""));   // "לא ידוע", "לא ידוע קוד 0": no value
const evR = x => /חשמל/.test(x || "") && !/בנזין|דיזל/.test(x);   // no engine size for these, whatever is typed
const fuelR = x => /^גפ.{0,2}מ.?$/.test(sp(x)) ? "גפ״מ" : x;   // the register types LPG as גפמ"
// "205\55 R16", "205/55R/16", "205/55/R16" and "205/55-R16" are one size; a size without an R, or of another form, stays as it is typed
// a truck's or a bus's rim that lost its point: "295/80R225" and "12R225" are rims of 22.5 inches
const RIMS = ["16.5", "17.5", "19.5", "22.5", "24.5"];
function rimR(t) { const i = EYE3 ? t.lastIndexOf("R") : -1; if (i < 0) return t; const z = t.slice(i + 1).trim(), n = [...z].findIndex(ch => !"0123456789.,".includes(ch)), a = n < 0 ? z : z.slice(0, n), q = RIMS.find(x => a === x || a === x.replace(".", "") || a === x.replace(".", ",")); return q && z[a.length] !== "/" ? t.slice(0, i + 1) + q + z.slice(a.length) : t; }
function tyreR(x) { const t = rimR(sp(sp(x).replace(/^[-\s]+/, "").split("\\").join("/").split(SUBC).join("/").split("/").filter((p, i, a) => p.trim() !== "" || a.length === 1).join("/")).toUpperCase()), m = t.match(/^(P?[0-9]{3})\s?\/\s?([0-9]{2})\s?[-/]?\s?(ZR|R)\s?[-/]?\s?([0-9]{2})(|[^0-9].*)$/); const q = t.match(/^([0-9]{3})([0-9]{2})([0-9]{2})([^0-9].*)?$/);   // typed with no signs, seven digits in a row
  return m ? m[1] + "/" + m[2] + m[3] + m[4] + m[5] : q && N(q[1]) >= 100 && N(q[1]) < 400 && N(q[1]) % 5 === 0 && N(q[2]) >= 20 && N(q[2]) % 5 === 0 && N(q[3]) >= 10 && N(q[3]) < 30 ? `${q[1]}/${q[2]}R${q[3]}${q[4] || ""}` : t; }
// a figure that is none: 1 cc (an electric scooter), 2 or 99,999 kg, a drive "חסר הנעה", a code "0", and in a tyre's place a load index ("91H") or an engine code
const JUNK_KG = new Set(["nefach_manoa", "mishkal_kolel", "mishkal_azmi", "mishkal_mitan_harama"]), JUNK_0 = new Set(["hanaa_nm", "degem_manoa", "degem_nm", "kinuy_mishari", "ramat_gimur"]);
const junkR = (k, x) => { const t = String(x).trim(), n = N(t); return JUNK_KG.has(k) ? n === 99999 || n > 0 && n < 10 : JUNK_0.has(k) ? t === "חסר הנעה" || t !== "" && [...t].every(c => c === "0") : /^(mida_)?zmig_(kidmi|ahori)$/.test(k) && dig(t).length < 4 && !/[0-9] ?[RX-] ?[0-9]{2}/i.test(t) && !/^[0-9]\.[0-9] ?- ?[0-9]$/.test(t); };   // "3.5-8" is a scooter's

// the price register keeps a company's name in screen order, the digits and the brackets reversed ("4002" for 2004), and cuts it at 30 letters inside בע"מ
const nameR = x => [...sp(x)].map(ch => ch === "(" ? ")" : ch === ")" ? "(" : ch).join("").split(/([0-9]+)/).map((p, i) => i % 2 ? [...p].reverse().join("") : p).join("").replace(/(^|[ )])בע["'׳״]{0,2}מ?\.?$/, "$1בע״מ");
const kmLim = ms => (d => (d.setUTCMonth(d.getUTCMonth() - 42), d.getUTCFullYear()))(new Date(`${String((ms || {}).upd || new Date().toISOString()).slice(0, 7)}-01T00:00:00Z`));   // the last model year most of whose cars had a yearly test, on the day the statistics were counted (the page's kmMaxYear)
const endR = x => sp(x).replace(/(^|[ )])בע["'׳״]{0,2}מ?\.?$/, "$1בע״מ");
const nameEq = x => sp(x).replace(/[\s"'׳״]/g, "");   // the quotes and the spaces are typography
const nameShape = x => sp(x).replace(/[א-ת]+/g, "א").replace(/[A-Za-z]+/g, "a");   // a small importer is a private person: a log line shows the shape of the name only
// the recall list's description holds 120 characters: one that fills them was cut inside a word, and ends at its last whole word with "…". One that fills them only with
// its double spaces (54 of 3,549) keeps its last word and gets the "…" too (CUT2: from the release that has it)
const STL_ONE = html.includes("new Set(SETTLEMENTS.filter(");   // the page counts the class actions, not our entries (two of them stand in two entries)
const WHOLE_R = html.includes("const REC_WHOLE =") ? ["לשריפה", "לתאונה", "להתלקחות", "לקצר", "לפציעה"] : null;   // from 28.12.2026: a full text that ends with what may happen keeps its last word, and three more ways to tell a driver what to do are known
const CUT2 = !!WHOLE_R || html.includes('if (all.length < 119) return recAbbr(s) + "…";');
const FEE_M = html.includes("isM(D) && !(num(D.w.mishkal_kolel) > 3500)");   // the licence fee of a commercial car stands on the page too
const KMT = html.includes("const kmTyp =");   // a car's km are held against those of its age and of its model (28.12.2026)
function recR(x) {
  let t = sp(x); const full = t.length >= 119, near = CUT2 && !full && String(x ?? "").length >= 118;
  if (t.includes(SUBC)) t = sp(t.split(SUBC).join(" "));
  t = sp(t.split(/\( ?\)/).map(q => q.trimEnd()).join(""));
  const o = t.indexOf("("), c = t.indexOf(")"), many = ch => t.split(ch).length;
  if (c > -1 && o > c && many("(") === many(")")) t = [...t].map(ch => ch === "(" ? ")" : ch === ")" ? "(" : ch).join("").replace(/\(\s+/g, "(").replace(/\s+\)/g, ")");
  t = t.replace(/\s+(?=[.,])/g, "").replace(/([א-ת])(?=\()/g, "$1 ").replace(/\)(?=[א-ת])/g, ") ");
  if ((near || full && WHOLE_R && WHOLE_R.includes(t.split(" ").at(-1))) && !".!?)".includes(t.slice(-1))) return abbrR(t) + "…";
  if (!full || ".!?)".includes(t.slice(-1))) return abbrR(t);
  const w = t.split(" "), head = w.slice(0, -1).join(" ");
  return abbrR((head.length > 71 ? head : t).replace(/[\s.,;:(-]+$/, "")) + "…";
}
// a text that was cut inside what the driver is told (twelve of 3,549): its last sentence advises, asks or sets a condition, and the page says that the words go on
const TOLD_R = ["להימנע", "מומלץ", "ממליץ", "מבקש", "להטעין", "להחנות"], toldR = t => { if (!EYE3 || !t.endsWith("…")) return t; const z = t.split(". ").at(-1); return z.endsWith("בתנאי…") || TOLD_R.some(w => z.split(/[^א-ת]+/).includes(w)) || WHOLE_R && (z.trim() === "ניתן…" || ["על הלקוח", "עליך להגיע"].some(w => z.includes(w))) ? t + " (ההנחיה נקטעה במאגר, שואלים את היבואן)" : t; };
// "על ידי", "על גבי" and "על פי" stand in 18 descriptions as abbreviations without their sign: the page writes them out
const ABBR_R = new Map([["עי", "על ידי"], ["עג", "על גבי"], ["עפי", "על פי"]]), abbrR = t => !EYE2 ? t : t.split(" ").map(w => { const m = w.match(/^(\(?)([א-ת]{2,3})([.,)]?)$/); return m && ABBR_R.has(m[2]) ? m[1] + ABBR_R.get(m[2]) + m[3] : w; }).join(" ");
// my own date formatter: YYYY-MM-DD -> DD/MM/YYYY, YYYY-M -> MM/YYYY, YYYYMM -> MM/YYYY
function fd(v) { const s = String(v).trim(); let m;
  if ((m = s.match(/^(\d{4})-(\d{2})-(\d{2})/))) return `${m[3]}/${m[2]}/${m[1]}`;
  if ((m = s.match(/^(\d{4})-(\d{1,2})$/))) return `${m[2].padStart(2, "0")}/${m[1]}`;
  if ((m = s.match(/^(\d{4})(\d{2})$/))) return `${m[2]}/${m[1]}`;
  if ((m = s.match(/^(\d{4})(\d{2})(\d{2})$/))) return `${m[3]}/${m[2]}/${m[1]}`;
  return s; }
const ymd = v => { const m = String(v || "").match(/^(\d{4})-?(\d{2})-?(\d{2})/); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
const ym = v => { const m = String(v || "").match(/^(\d{4})-?(\d{1,2})/); return m ? new Date(+m[1], +m[2] - 1, 1) : null; };
const today = (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); })();
const ORD = ["", "ראשונה", "שנייה", "שלישית", "רביעית", "חמישית", "שישית", "שביעית", "שמינית", "תשיעית", "עשירית"];
const FEE = (() => { const t = html.slice(html.indexOf("const FEE_TABLE"), html.indexOf("};", html.indexOf("const FEE_TABLE"))); const o = {}; for (const m of t.matchAll(/(\d):\[([\d,]+)\]/g)) o[m[1]] = m[2].split(",").map(Number); return o; })();
const FEE_END = html.includes("const feeYear =");   // the page that counts the car's age on the renewal date written in the licence (28.12.2026)

/* ---------- my own raw reads ---------- */
const TEXT_PLATE = new Set(["cancel2010", "cancel2000"]);   // plate column is text there (zero-padded); numeric everywhere else
async function rowsByPlate(set, plate, look = 0) {
  const forms = TEXT_PLATE.has(set.key) ? [String(plate), plate.padStart(7, "0"), plate.padStart(8, "0")] : [Number(plate)];
  let err = null, ok = false;
  for (const v of [...new Set(forms)]) {
    try { const r = await search(set.id, {filters: {[set.field]: v}, limit: 50 + look}); ok = true; if (r.records.length) return {rows: r.records}; }
    catch (e) { err = e; if (e.status === 404) break; }
  }
  return {rows: [], err: ok ? null : (err && err.message) || "error"};
}
async function modelRowsMine(id, R, look = 0) {
  let err = null, ok = false;
  for (const f of [{tozeret_cd: N(R.tozeret_cd), degem_cd: N(R.degem_cd)}, {tozeret_cd: String(R.tozeret_cd).trim(), degem_cd: String(R.degem_cd).trim()}]) {
    try { const r = await search(id, {filters: f, limit: 300 + look, sort: "shnat_yitzur desc"}); ok = true; if (r.records.length) return {rows: r.records}; } catch (e) { err = e; }   // as the app asks (newest years first)
  }
  return {rows: [], err: ok ? null : (err && err.message) || "error"};   // a list that did not answer is not a model with no rows
}
let RECALL_LIST = null;
async function recallList() {
  if (RECALL_LIST) return RECALL_LIST;
  // sorted by _id to a short page with nothing past it (deep audit 22.11 B5): unsorted pages are not stable and r.total is no measure. A read
  // that stops early or finds nothing throws, and the recall checks are skipped with a NOTE rather than run on part of the list
  const all = [];
  for (let off = 0; ; off += 1000) {
    const r = await search(MODEL.recalls, {limit: 1000, offset: off, sort: "_id"}); all.push(...r.records);
    if (r.records.length < 1000) {
      if (!all.length) throw new Error("the recall list answered no rows");
      if ((await search(MODEL.recalls, {limit: 1, offset: all.length, sort: "_id"})).records.length) throw new Error(`the read stopped after ${all.length} rows, and the list goes on`);
      break;
    }
  }
  return RECALL_LIST = all;
}
// brand of the register's maker name -> the recall list's TOZAR_TEUR (English); my own table
const BRANDS = [[/טויוטה/, /TOYOTA|LEXUS/], [/לקסוס/, /LEXUS|TOYOTA/], [/יונדא/, /HYUNDAI/], [/קיה/, /\bKIA\b/], [/מאזדה|מזדה/, /MAZDA/], [/סקודה/, /SKODA|VOLKSWAGEN/], [/פולקסווגן|פולקסוואגן/, /VOLKSWAGEN|\bVW\b/],
  [/סיאט/, /SEAT/], [/קופרה/, /CUPRA|SEAT/], [/אאודי|אודי/, /AUDI/], [/ניסאן|ניסן/, /NISSAN|INFINITI/], [/מיצובישי/, /MITSUBISHI/], [/סוזוקי/, /SUZUKI/], [/הונדה/, /HONDA/], [/סובארו/, /SUBARU/],
  [/פיג.?ו|פז.?ו/, /PEUGEOT/], [/סיטרואן/, /CITROEN/], [/רנו/, /RENAULT|DACIA/], [/דאצ.?יה/, /DACIA/], [/אופל/, /OPEL/], [/שברולט/, /CHEVROLET/], [/פורד/, /FORD|LINCOLN/], [/פיאט קרי+זלר/, /FIAT|JEEP/], [/פיאט/, /FIAT/], [/ג.?יפ/, /JEEP|CHRYSLER/],
  [/ב\.? ?מ\.? ?וו|במוו|BMW/, /BMW|\bMINI\b/], [/מרצדס/, /MERCEDES|DAIMLER/], [/מיני/, /\bMINI\b|BMW/], [/וולוו|וולבו/, /VOLVO/], [/טסלה/, /TESLA/], [/BYD|בי ?וו?י ?די/, /BYD/], [/ג.?ילי/, /GEELY/], [/צ.?רי/, /CHERY/],
  [/(?<![א-ת])מ\.? ?ג(?![א-ת])|אם.?ג.?י|\bMG\b/, /\bMG\b|SAIC/], [/אלפא/, /ALFA/], [/לנד ?רובר|ריינג|רובר/, /LAND ?ROVER|RANGE|\bROVER/], [/י?ג.?ואר/, /JAGUAR/], [/פורשה/, /PORSCHE/], [/איסוזו/, /ISUZU/],
  [/סאנג|קיי ?ג.?י|KGM/, /SSANG|KGM/], [/דודג/, /DODGE|\bRAM\b/], [/קרי+זלר/, /CHRYSLER|JEEP|DODGE/], [/ראם/, /\bRAM\b/], [/לינק(?!ולן)/, /LYNK/], [/פולסטאר/, /POLESTAR/], [/סמארט/, /SMART|MERCEDES/], [/ג.?נסיס/, /GENESIS/],
  [/קאדיל[אי]?ק/, /CADILLAC/], [/ג.?י[ .]?א[מם]|GMC/, /GMC|HUMMER|CHEVROLET/], [/איווקו/, /IVECO/], [/זיקר/, /ZEEKR/], [/אקספנג/, /XPENG/], [/ליפמוטור/, /LEAPMOTOR/], [/ג.?אקו/, /JAECOO/], [/אומודה/, /OMODA/],
  [/די ?אס|^DS/, /\bDS\b/], [/מקסוס/, /MAXUS/], [/ימאהה/, /YAMAHA/], [/קוואסאקי/, /KAWASAKI/], [/הארלי/, /HARLEY/], [/דוקאטי/, /DUCATI/], [/ק.?ט.?מ|KTM/, /KTM/], [/פיאג.?ו/, /PIAGGIO/], [/ספה/, /VESPA|PIAGGIO/], [/סאן ?יאנג|SYM/, /SYM|SANYANG/], [/קימקו|קואנג ?יאנג/, /KYMCO|KWANG/], [/דיפאל/, /DEEPAL|CHANGAN/],
  // 24.12.2026: makers the table did not know, 42,459 cars in all. A recall missing from their pages was never asked for (tools/recall-brands.mjs lists such makers)
  [/מרוטי/, /SUZUKI/], [/די+מלר ?קרי+זלר/, /MERCEDES|DAIMLER|CHRYSLER/], [/ביואיק/, /BUICK|GMC/], [/מזארטי/, /MASERATI/], [/בנטלי/, /BENTLEY/], [/פרארי/, /FERRARI/], [/האמר/, /HUMMER/],
  [/גרייט ?וול/, /GREAT ?WALL/], [/סאאב/, /\bSAAB\b/], [/מאן/, /\bMAN\b/], [/פונטיאק/, /PONTIAC/], [/לינקולן/, /LINCOLN|FORD/]];
const BRANDS_AT = BRANDS.map(([he, en]) => [new RegExp("^(?:" + he.source + ")"), en]);
const brandRe = (mk, lat) => { mk = String(mk || "").trim(); lat = String(lat || "").trim().toUpperCase();
  for (const [he, en] of BRANDS_AT) if (he.test(mk)) return en;     // the Hebrew maker name, from its first word
  for (const [, en] of BRANDS) if (lat && en.test(lat)) return en;  // else the Latin maker name, when the row has one
  return null; };

/* ---------- sampling (inside the runner, deterministic by seed) ---------- */
async function count(id, filters, q) { const p = {limit: 0}; if (filters && Object.keys(filters).length) p.filters = filters; if (q) p.q = q; return (await search(id, p)).total; }
async function rowAt(id, filters, q, off, field) { const p = {limit: 1, offset: off, fields: field}; if (filters && Object.keys(filters).length) p.filters = filters; if (q) p.q = q; const r = await search(id, p); return r.records[0] && r.records[0][field]; }
const OWNS = (OPTS.owns || "פרטי|ליסינג|השכרה|חברה").split("|");
const FUELS = [{k: "petrol", f: {sug_delek_nm: "בנזין"}}, {k: "diesel", f: {sug_delek_nm: "דיזל"}}, {k: "ev", f: {sug_delek_nm: "חשמל"}}, {k: "hybrid", f: {sug_delek_nm: "בנזין"}, q: "HYBRID"}, {k: "phev", f: {sug_delek_nm: "חשמל/בנזין"}}];
const HYB = ["HYBRID", "HEV", "HSD"];
const MAKES = (OPTS.makes || "טויוטה יפן|יונדאי קוריאה|קיה ד. קוריאה|מזדה יפן|סקודה צ'כיה|מיצובישי יפן|סוזוקי יפן|פולקסווגן גרמנ|רנו צרפת|פיג'ו צרפת|ניסאן אנגליה|הונדה יפן|סובארו יפן|אאודי גרמניה|מרצדס בנץ גרמנ|ב מ וו גרמניה|סיטרואן צרפת|אופל גרמניה|שברולט ד.קוריא|פורד גרמניה|סיאט ספרד|ג'יפ ארהב\"|טויוטה טורקיה|יונדאי טורקיה|צ'רי סין|וולבו בלגיה").split("|").filter(Boolean);
async function sample() {
  const cases = [], seen = new Set();
  if (LOCAL_MOCK && LOCAL_MOCK.plates) return LOCAL_MOCK.plates.map((x, i) => ({id: "c" + String(i + 1).padStart(3, "0"), plate: String(x.plate), from: x.from || "active", why: x.why || "local", drawn: !!x.drawn}));
  // a number of fewer than five digits is refused by the page on purpose: 7,196 vehicles of the 1930s to the 1950s, nearly all in the register of the older inactive ones (25.12.2026)
  const add = (plate, from, why) => { plate = String(plate || "").replace(/\D/g, ""); if (!/^0*[1-9]\d{4,7}$/.test(plate) || seen.has(plate)) return false; seen.add(plate); cases.push({id: "c" + String(cases.length + 1).padStart(3, "0"), plate, from, why, drawn: true}); return true; };
  const act = SET("active").id;
  for (let i = 0; i < NACT; i++) {
    const y = 2005 + (i % 22), o = OWNS[Math.floor(i / 22) % OWNS.length], fu0 = FUELS[(i + Math.floor(i / 22)) % FUELS.length], fu = fu0.q ? {...fu0, q: HYB[i % HYB.length]} : fu0;
    const mk = OPTS.makes && MAKES.length && i % 3 === 0 ? MAKES[pickOf("mk" + i, MAKES.length)] : null;
    const tries = [...(mk ? [[mk, fu, o]] : []), [null, fu, o], [null, null, o], [null, fu, null], [null, null, null]];
    let done = false;
    for (const [m, f, ow] of tries) {
      if (done) break;
      const filt = {shnat_yitzur: y, ...(f ? f.f : {}), ...(ow ? {baalut: ow} : {}), ...(m ? {tozeret_nm: m} : {})};
      let tot = 0; try { tot = await count(act, filt, f && f.q); } catch { continue; }
      if (!tot) continue;
      for (let k = 0; k < 2 && !done; k++) {
        try { const p = await rowAt(act, filt, f && f.q, pickOf(`a${i}.${k}`, tot), "mispar_rechev"); done = add(p, "active", `y=${y} own=${ow || "*"} fuel=${f ? f.k : "*"}${m ? " make=" + m : ""} of ${tot}`); } catch {}
      }
    }
  }
  // one car from each of the other registers first, starting at a register that turns with the seed, then more by weight: a small rare=
  // (the daily check's 10) still reaches every register, the motorcycle, heavy and public ones included
  const RARE_W = [["inactive", 2], ["inactive2", 1], ["cancel", 2], ["cancel2010", 1], ["cancel2000", 1], ["import", 3], ["moto", 2], ["heavy", 2], ["public", 1]]
    .filter(([k]) => !OPTS.regs || OPTS.regs.split(/[ |+,]/).includes(k));   // regs=moto|heavy|public samples only those
  const turn = pickOf("rare-turn", RARE_W.length), ring = [...RARE_W.slice(turn), ...RARE_W.slice(0, turn)], plan = ring.map(([k]) => k);
  while (ring.length && plan.length < NRARE) for (const [k, w] of ring) for (let j = 0; j < w; j++) plan.push(k);
  const tots = {}, nth = {};
  for (const k of plan.slice(0, Math.max(0, NRARE))) {
    const s = SET(k); if (!s) continue;
    if (!(k in tots)) { tots[k] = 0; try { tots[k] = await count(s.id, null); } catch (e) { console.log(`sample ${k}: ${e.message}`); } }
    if (!tots[k]) continue;
    const j = nth[k] = (nth[k] ?? -1) + 1;
    try { for (let t = 0; t < 3; t++) if (add(await rowAt(s.id, null, null, pickOf(`r${k}${j}${t ? "." + t : ""}`, tots[k]), s.field), k, `${k} of ${tots[k]}`)) break; } catch (e) { console.log(`sample ${k}: ${e.message}`); }
  }
  return cases;
}

/* ---------- raw facts for one plate ---------- */
// which register is the car, written from the app's stated rules (index.html, "which register is the car", 20.10.2026):
//  - active, personal import and public are always read; the rare registers only when active has no row and answered
//  - the car is the first main register's row (PLATE_SETS order); a cancel row with a later import row of the same maker tested after the
//    cancellation is a car registered again: the import row goes first
//  - another main register's row adds only fields that name and describe the vehicle, and only for the same vehicle (maker and model codes,
//    or the chassis number); a motorcycle or heavy row (no dates) borrows the licence and test dates of the same vehicle's import row, and the
//    licence date of its public row while that is not permanently cancelled; a cancel row takes its reason from the public row of the same
//    cancellation
//  - the public register's cancellation code: a permanent one (2, 3, 5, 6, 8) is off the road, a deposit (C, S) or a removal by the police or
//    the safety patrol (A, B, Z, R) is a temporary hold beside the car; beside an active row only a temporary hold counts
const MAIN_ORDER = SETS.filter(s => s.role === "main").map(s => s.key);
const RARE = MAIN_ORDER.filter(k => !["active", "import", "public"].includes(k));
const NODATES = new Set(SETS.filter(s => s.nodates).map(s => s.key));
const NO_TEST_KEYS = new Set([...NODATES, "inactive2"]);   // registers that publish no test or licence dates (a row of one that has them is reported)
const toD = v => { const m = String(v ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/); if (!m || +m[1] < 1950) return null; const d = new Date(+m[1], +m[2] - 1, +m[3]); return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null; };
const sameN = (a, b, k) => !!a && !!b && isN(a[k]) && isN(b[k]) && N(a[k]) === N(b[k]);
const vinOf = r => String(r && (r.misgeret || r.mispar_shilda || r.shilda) || "").trim().toUpperCase();
const sameCarR = (a, b) => sameN(a, b, "tozeret_cd") && sameN(a, b, "degem_cd") || !!vinOf(a) && vinOf(a) === vinOf(b);
const sameDay = (x, y) => { const a = toD(x), b = toD(y); return !!a && !!b && +a === +b; };
const ID_F = new Set(["tozeret_cd", "tozeret_nm", "tozeret_eretz_nm", "tozar", "degem_cd", "degem_nm", "kinuy_mishari", "sug_degem", "ramat_gimur",
  "shnat_yitzur", "tzeva_cd", "tzeva_rechev", "sug_delek_nm", "misgeret", "mispar_shilda", "shilda", "sug_rechev_cd", "sug_rechev_nm", "degem_manoa",
  "tozar_manoa", "mispar_manoa", "nefach_manoa", "hespek", "hanaa_nm", "mispar_mekomot", "mispar_mekomot_leyd_nahag", "mishkal_kolel", "mishkal_azmi", "mishkal_mitan_harama",
  "sranim", "zmig_kidmi", "zmig_ahori", "mida_zmig_kidmi", "mida_zmig_ahori"]);
const LEND = {import: new Set(["tokef_dt", "mivchan_acharon_dt", "moed_aliya_lakvish"]), public: new Set(["tokef_dt"])};
// the lending row also names the type and colour the moto and heavy registers lack (index.html LENT_ID, 28.10)
const LENT_I = new Set(["sug_rechev_cd", "sug_rechev_nm", "tzeva_cd", "tzeva_rechev"]);
const WHYS = html.includes("const GONE_WHY ="), WHY_R = {2: "ביטול רישום לפני מכירה", 3: "פירוק", 5: "העברה לחו״ל", 6: "העברה לרשות הפלסטינית", 8: "אובדן גמור", M: "צו משטרתי להשמדת הרכב"}, ORDER = html.includes('cd === "M"');
function pubSt(r) {
  const cd = String(r.bitul_cd ?? "").trim().toUpperCase(), nm = String(r.bitul_nm || "").trim();
  if (cd === "0" || /לא מבוטל/.test(nm) || !cd && !nm) return null;
  if (ORDER && (cd === "M" || nm.includes("השמד"))) return {gone: true};   // a police order to destroy it: for good, though its words name the police
  const dep = /^[CS]$/.test(cd) || /הפקד/.test(nm), patrol = cd === "B" || /ניידת/.test(nm), cop = /^[AZR]$/.test(cd) || /משטרה/.test(nm), crash = EYE && !dep && !patrol && cop && (cd === "Z" || nm.includes("תאונה"));
  if (!dep && !patrol && !cop && (/^[23568]$/.test(cd) || /בטול|ביטול|אובדן|פרוק|העברה/.test(nm))) return {gone: true};
  return {status: dep ? "הרישיון מופקד" : patrol ? "הורד מהכביש בידי ניידת בטיחות" : cop ? "הורד מהכביש בידי המשטרה" + (crash ? " אחרי תאונה" : "") : nm || "לא פעיל", nm, dt: r.bitul_dt, temp: dep || patrol || cop, crash};
}
// the catalogue the app reads model recalls from (catalog-data branch): how far the per-car list reaches (meta.recHz, meta.recIn) and, per maker,
// the models and years that list holds for each recall (r/<cd>.json "l") and the rows it adds (x: sister brands, recalls only the list names)
const CAT = "https://raw.githubusercontent.com/ddsabag/vehicle-app/catalog-data/";
let CAT_META; const CAT_R = new Map();
async function catJson(p) { try { const r = await fetch(CAT + p, {signal: AbortSignal.timeout(30000)}); return r.ok ? await r.json() : null; } catch { return null; } }
const catCdOf = cd => String(N(cd) || String(cd || "").trim());
async function catMetaMine() { if (CAT_META === undefined) CAT_META = await catJson("meta.json"); return CAT_META; }
async function catRecMine(cd) { cd = catCdOf(cd); if (!CAT_R.has(cd)) CAT_R.set(cd, await catJson(`r/${cd}.json`)); return CAT_R.get(cd); }

/* our own file of sizes and official figures (specs/<maker code>.json, from 1.2027), read a second time: the one on the site as the page takes it, else the checkout's */
const SPECS_ON = html.includes("const specFile ="), SPEC_F = new Map();
async function specFileMine(cd) { cd = catCdOf(cd); if (!SPEC_F.has(cd)) { let j = null;
  if (!LOCAL_MOCK) try { const r = await fetch(`https://luchit.app/specs/${cd}.json`, {signal: AbortSignal.timeout(20000)}); if (r.ok) j = await r.json(); } catch {}
  if (!j) try { j = JSON.parse(fs.readFileSync(`specs/${cd}.json`, "utf8")); } catch {}
  SPEC_F.set(cd, j); } return SPEC_F.get(cd); }
/* the row of this car's version beside one of its model rows: type and model code, its own year or else the nearest of two years around (of two as near, the later) */
function specRowMine(X, R, w) { const j = X.spec, y = N(R.shnat_yitzur), g = N(R.degem_cd); if (!j || !w || !Object.keys(w).length || !y || isNaN(g)) return null;
  const m = j.m[(E(R.sug_degem) ? String(w.sug_degem || "P") : String(R.sug_degem)).trim().toUpperCase() + g]; if (!m) return null;
  for (const d of [0, 1, -1, 2, -2]) if (m[y + d] !== undefined) { const a = j.rows[m[y + d]]; return Object.fromEntries(j.f.map((k, i) => [k, a[i]])); } return null; }

async function raw(c, look = 0) {   // look: which ask of the same car this is (another limit each time, so that no answer kept on the way is given twice)
  const out = {sets: {}, errs: {}};
  const read = async k => { const r = await rowsByPlate(SET(k), c.plate, look); out.sets[k] = r.rows; if (r.err) out.errs[k] = r.err; };
  for (const k of ["active", "import", "public"]) await read(k);
  const rare = !out.sets.active.length && !out.errs.active;
  if (rare) for (const k of RARE) await read(k);
  const extra = fnv(c.id) % 4 === 0;   // one active car in four is also looked up in the disability-tag list
  for (const k of ["cont", "tech", "owners", "recall", "dpf", ...(rare || extra ? ["tag"] : [])]) await read(k);
  let mains = MAIN_ORDER.filter(k => (out.sets[k] || []).length);
  { const c0 = mains[0] && /^cancel/.test(mains[0]) && out.sets[mains[0]][0], im = (out.sets.import || [])[0], t = im && toD(im.mivchan_acharon_dt), b = c0 && toD(c0.bitul_dt);
    if (c0 && im && sameN(c0, im, "tozeret_cd") && t && b && t > b) mains = ["import", ...mains.filter(k => k !== "import")]; }
  const p0 = mains[0] || null, top = p0 && out.sets[p0][0], R = {}, lent = new Set(); let datesFrom = null;
  const fill = (r, keys) => Object.entries(r || {}).filter(([k, x]) => (!keys || keys.has(k)) && E(R[k]) && !E(x) && !unkR(x) && !junkR(k, x)).map(([k, x]) => (R[k] = k === "tozeret_nm" && uncut(x) || x, k));   // "לא ידוע" is no value: another register may hold the real one
  if (top) fill(top);
  for (const k of mains.slice(1)) {
    const r = out.sets[k][0];
    if (sameCarR(top, r)) fill(r, ID_F);
    if (NODATES.has(p0) && LEND[k] && !(k === "public" && (pubSt(r) || {}).gone) && sameN(top, r, "tozeret_cd") && sameN(top, r, "shnat_yitzur")) {
      lent.add(k); if (fill(r, LEND[k]).some(f => f !== "moed_aliya_lakvish")) datesFrom = datesFrom || k; fill(r, LENT_I); }
    if (/^cancel/.test(p0) && k === "public" && (pubSt(r) || {}).gone && sameDay(top.bitul_dt, r.bitul_dt)) fill(r, new Set(["bitul_nm"]));
  }
  if ((out.sets.import || [])[0] && E(R.sug_yevu)) R.sug_yevu = out.sets.import[0].sug_yevu;
  fill((out.sets.cont || [])[0]); fill((out.sets.tech || [])[0]);
  const pub = (out.sets.public || [])[0];
  const ps = !p0 || !pub ? null : p0 === "public" || lent.has("public") ? pubSt(pub) : p0 === "active" && sameCarR(top, pub) ? (st => st && !st.gone ? st : null)(pubSt(pub)) : null;
  Object.assign(out, {primary: p0, mains, R, lent, datesFrom, ps, hold: ps && !ps.gone ? ps : null, gone: !!(ps && ps.gone)});
  out.cancelled = !!p0 && (/^cancel/.test(p0) || out.gone);
  out.noTest = !!p0 && NO_TEST_KEYS.has(p0) && !datesFrom;
  if (!E(R.tozeret_cd) && !E(R.degem_cd)) {
    for (const k of ["wltp", "price"]) { const r = await modelRowsMine(MODEL[k], R, look); out[k] = r.rows; if (r.err) out.errs["model." + k] = r.err; }
    if (!E(R.kinuy_mishari) && isN(R.shnat_yitzur) && (fnv(c.id + "k") % 3 === 0 || c.from !== "active")) { try { out.cohort = await count(SET("active").id, {kinuy_mishari: R.kinuy_mishari, shnat_yitzur: N(R.shnat_yitzur)}); } catch {} }
    out.catRec = await catRecMine(R.tozeret_cd); if (SPECS_ON) out.spec = await specFileMine(R.tozeret_cd);
  } else { out.wltp = []; out.price = []; }
  out.catMeta = await catMetaMine();
  return out;
}

/* ---------- the page, read like a user ---------- */
const BLOCK = /cloudflareinsights|google-analytics|googletagmanager|doubleclick|googlesyndication|facebook\.(com|net)|clarity\.ms|hotjar|luchit\.app\/api\/e/;
let browser, ctx, BASE;
async function startBrowser() {
  const root = process.cwd();
  const TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".json": "application/json", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".txt": "text/plain"};
  const server = http.createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, "http://x").pathname); if (p.endsWith("/")) p += "index.html";
    const f = path.join(root, p);
    if (!f.startsWith(root) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
    res.writeHead(200, {"content-type": TYPES[path.extname(f)] || "application/octet-stream"}); fs.createReadStream(f).pipe(res);
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r)); server.unref();
  BASE = `http://127.0.0.1:${server.address().port}/`;
  const {chromium} = await import("playwright");
  browser = await chromium.launch(process.env.AUDIT_CHROME ? {executablePath: process.env.AUDIT_CHROME} : {});
  ctx = await browser.newContext({viewport: {width: 1100, height: 900}, locale: "he-IL", timezoneId: "Asia/Jerusalem", serviceWorkers: "block"});
  await ctx.addInitScript(() => { try { localStorage.setItem("analyticsOff", "1"); localStorage.setItem("reviewAsked", "1"); } catch {} });
  await ctx.route("**/*", route => BLOCK.test(route.request().url()) ? route.abort() : route.continue());
  if (LOCAL_MOCK) await ctx.route(/data\.gov\.il/, route => LOCAL_MOCK.hang && LOCAL_MOCK.hang(route.request().url()) ? null : route.fulfill({status: 200, contentType: "application/json", headers: {"access-control-allow-origin": "*"}, body: JSON.stringify(LOCAL_MOCK.answer(route.request().url()))}));   // local harness test only
  if (LOCAL_MOCK && LOCAL_MOCK.rawFile) await ctx.route(/raw\.githubusercontent\.com/, route => { const f = LOCAL_MOCK.rawFile(route.request().url()); return f ? route.fulfill({status: 200, contentType: f.type, headers: {"access-control-allow-origin": "*"}, body: f.body}) : route.fulfill({status: 404, body: ""}); });
}
// version B of the car page (app design review 22.12.2026): four facts under the name (dl.fx4) in place of the pills, the findings as the rows of one
// card, and most cards as rows that open in place and carry the card's old name (data-card). Both pages are read into one shape, so one set of
// checks serves both
const FX = /<dl class="fx4["$]/.test(html);   // (in the new look the class is put together in place: fx4${… " l"})
// the same page in its next look (design thread, 23.12.2026): a sentence stands over the findings in place of a title and a number, every finding ends with a
// word of its state, the year moved to the grey line, a hand's label says "at least" or "in Israel" beside it, the changes are one sentence, and the parts
// of a line are joined with commas. Where only the wording moved it is read back into the old words, so the checks below stay one set for every page
const LOOK = html.includes('<h2 class="say">'), SOLD = html.includes('.sold && "כמה הדגם נפוץ"');   // SOLD: the value's line says that the model's counts are in it
// DAY: a deal's last day is written only when a source states it (index.html stlDay); BY: a deadline of our own count that comes before it (stlBy, 28.12.2026)
const DAY = html.includes("const stlDay ="), BY = html.includes("const stlBy =");
// ABT: a deal whose end is our own estimate says "about when" once it is near (stlAbout), one whose last day was not published says that (stlOpen), and a deadline of our own count that has
// a later end too is told until that end (by.to, stlLate)
// ENDS: a licence that ends within a week of the check is a thing to settle before the transfer, and within a month a word (transferCheck, 28.12.2026)
const ENDS = html.includes("אם ההעברה תהיה אחרי התאריך הזה");
const ABT = html.includes("const stlAbout ="), STL_ABOUT = d => `${d.getDate() > 20 ? "בסוף" : d.getDate() > 10 ? "באמצע" : "בתחילת"} ${["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"][d.getMonth()]} ${d.getFullYear()}`;
/* the settlements that can apply to a car, worked out here from the fields of settlements.json and the register's row (the page does it in stlCompile and settlementsFor):
   names, years, colour, fuel, engine size, and for a benefit counted from delivery (`age`) the months since the car went on the road. Before 24.12.2026 the page counted
   that age in whole calendar years, and three deals with no age at all were shown to about 130,000 cars after their time */
const STL_MONTHS = html.includes("function stlYoung(");
function stlWant(all, r, cc, now){
  const up = t => String(t || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, ""), mk = up(String(r.tozeret_nm || "").replace(/^אודי(?![א-ת])/, "אאודי")), md = up(`${r.kinuy_mishari || ""}${r.degem_nm || ""}`), y = E(r.shnat_yitzur) ? 0 : N(r.shnat_yitzur);
  const has = (p, t, f) => new RegExp(p, f).test(String(t || "")), day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`, between = (ys, v) => !Array.isArray(ys) || (v >= ys[0] && v <= ys[1]);
  const road = String(r.moed_aliya_lakvish || "").match(/^(\d{4})-?(\d{1,2})/), own = road && +road[2] >= 1 && +road[2] <= 12 && +road[1] >= y - 1, months = own ? now.getFullYear() * 12 + now.getMonth() + 1 - (+road[1] * 12 + +road[2]) : null;
  const why = e => {
    if (day > e.until) return "ended";
    if (!has(e.mk, mk) || (e.md && !has(e.md, md)) || (e.not && has(e.not, md))) return "another model";
    if (!between(e.y, y)) return "another year";
    if ((e.m || []).length && !e.m.some(a => (!a.md || has(a.md, md)) && (!a.not || !has(a.not, md)) && between(a.y, y))) return "another model or year";
    if (e.color && !has(e.color, r.tzeva_rechev)) return "another colour";
    if ((e.fuel && !has(e.fuel, r.sug_delek_nm)) || (e.nofuel && has(e.nofuel, r.sug_delek_nm))) return "another fuel";
    if (e.made && !E(r.tozeret_nm) && !has(e.made, r.tozeret_nm)) return "another factory";
    if (e.txt && !has(e.txt, [r.sug_delek_nm, r.ramat_gimur, r.kinuy_mishari, r.degem_nm].map(v => v ?? "").join(" "), "i")) return "another version";
    if (e.cc && (cc > 0 ? cc < e.cc[0] || cc > e.cc[1] : !e.ccAny)) return "another engine";
    if (e.age && (STL_MONTHS && months !== null ? months > e.age * 12 : now.getFullYear() - y > e.age)) return `past ${e.age} years`;
    return ""; };
  return all.map(x => ({t: sp(x.t), id: x.rule.id, why: why(x.rule)}));
}
function collect(deep) {
  const T = el => (el ? el.textContent : "").replace(/\s+/g, " ").trim();
  const panel = document.querySelector("#tabpanel");
  // what sits in a row with a card's name belongs to that row alone, not to the card around it
  const BOX = "section.card, [data-card]", folds = d => !!d.querySelector(":scope > .fnd-in");   // folds: the row that folds the plain facts, not a finding
  // the new look: the state word at the end of a row with its colour (r, y, g, n), and a bar with what stands under its two ends
  const word = r => { const w = r.querySelector(":scope > .stw, :scope > summary > .stw"); return {w: T(w), c: ((w && w.className.match(/\b[rygn]\b/)) || [""])[0]}; };
  const fig = e => e ? {w: [...e.querySelectorAll(":scope > i > u")].map(u => parseFloat(u.style.width)), t: [...e.querySelectorAll(":scope > span > span")].map(T)} : null;
  const cards = panel ? [...panel.querySelectorAll(BOX)].map(c => { const all = q => [...c.querySelectorAll(q)].filter(e => e.closest(BOX) === c), one = q => all(q)[0]; return {
    title: c.dataset.card || T(one(".head h2")), count: T(one(".head .count")), val: T(c.querySelector(":scope > summary .v")),   // val: what a closed row says
    // the findings card: the number beside its title, its amber and red rows, and the closed row that folds the plain facts with what it folds
    // the new look (12/2026) says the number in the card's own title: "ריקול אחד פתוח, ועוד 2 דברים לברר"
    head: T(one(".head small")), say: T(c.querySelector(":scope > h2.say")), tells: !c.querySelector(":scope > h2.say") ? [] : [...c.querySelectorAll(":scope > .fnd, :scope > .ckl, :scope > .fnd > .fnd-in > .fnd")].map(r => ({
      k: ["bad", "warn", "ok", "info", "plain"].find(x => r.classList.contains(x)) || "ok", t: T(r.querySelector(":scope > .t > b, :scope > summary > .t > b")), ...word(r), line: r.dataset.line || "", fold: folds(r), open: r.classList.contains("fnd-open")})),
    flagged: c.querySelectorAll(":scope > .fnd.bad, :scope > .fnd.warn, :scope > .ckl.warn").length,
    more: all("details.fnd").filter(folds).map(d => ({t: T(d.querySelector("summary b")), s: T(d.querySelector("summary small")), in: [...d.querySelectorAll(".fnd-in > details.fnd > summary .t b")].map(T)}))[0] || null,
    facts: all("dl.facts > div, .dims dl > div").map(d => [T(d.querySelector("dt")), T(d.querySelector("dd"))]),
    text: T(one(".fold-body") || (c.dataset.card ? c.querySelector(".fnd-card") || c : null)),
    recalls: all(".recall").map(r => ({b: T(r.querySelector("b")), note: T(r.querySelector(".note")), text: T(r)})),
    rlist: all(".rlist > li").map(li => ({dim: li.classList.contains("dim"), time: T(li.querySelector("time")), pill: T(li.querySelector(".pill")), b: T(li.querySelector(":scope > b")), note: T(li.querySelector(":scope > .note"))})),
    timeline: all(".timeline > li").map(li => ({time: T(li.querySelector("time")), text: T(li.querySelectorAll(":scope > span")[1]), dur: T(li.querySelector(".dur"))})), ownNow: T(one(".own-now b")),
    // version B's value card writes its range under its title and the list price as a line
    grid: [...all(".tow-grid > *").map(d => ({k: T(d.querySelector(".k")), v: T(d.querySelector(".v"))})), ...all(".bv-n").map(e => ({k: T(one(".head h2")), v: T(e)})), ...all(".bv-new").map(e => ({k: T(e).split(":")[0], v: T(e.querySelector("bdi"))}))],
    hook: T(one(".hook-box")), ban: T(one(".tow-ban")), firstOwn: T(one(".first-own b")), firstSay: T(one(".first-own span")),
    items: [...all(".insights > li").map(li => T(li.querySelector("b"))), ...all("details.fnd").filter(d => !folds(d)).map(d => T(d.querySelector("summary .t b")))],
    marks: all(".insights > li").map(li => li.classList.contains("ok") ? "ok" : "warn"), lv: all(".insights > li").map(li => ["bad", "warn", "ok", "info"].find(k => li.classList.contains(k)) || ""),
    finds: all("details.fnd").filter(d => !folds(d)).map(d => ({t: T(d.querySelector("summary .t b")), p: T(d.querySelector(".fnd-body")), s: T(d.querySelector("summary .t small"))})),   // s: what the closed line says under the title
    stl: all(".stl-h b, .stl-h h3").map(T), stlx: all("li.stl").map(T),   // stlx: a settlement's whole text
    name: T(one(".head h2") || c.querySelector(":scope > summary > .t")),   // the title as it stands on the screen (title: the name the card had before)
    chk: [...all(".chk > .y, .chk.y > li").map(e => "+" + T(e)), ...all(".chk > .n, .chk.n > li").map(e => "-" + T(e))],   // a system ticked as fitted, or crossed out
    // the new look: the value beside the price as new, and the model's figures, each with what it is held against, its word and two bars (o: the bar it is held against)
    fig: c.dataset.card ? fig(one(".fig")) : null,
    mst: all(".mst > li").map(li => ({t: T(li.querySelector(".t > b")), n: T(li.querySelector(".t > small")), ...word(li), bars: [...li.querySelectorAll(".vs2 > i")].map(i => ({o: i.classList.contains("o"), w: parseFloat(i.style.width)}))})),
    steps: all(".bsteps > li.st").map(li => ({t: T(li.querySelector("summary b")), body: T(li.querySelector(".bs-body"))})),   // the buy plan's steps
    // "אפשר להעביר בעלות?": its summary and rows (a row's class is its mark: ok, bad, warn, unk, info), in the buyer card and in the fourth stage
    xfer: all(".xfer").map(x => ({sum: T(x.querySelector(".xsum")), rows: [...x.querySelectorAll(".xrows > li")].map(li => ({k: li.className, t: T(li.querySelectorAll(":scope > span")[1])}))})),
    notes: all("p.note").map(T),
  }; }) : [];
  const stats = panel ? [...panel.querySelectorAll(".stats .stat")].map(s => ({k: T(s.querySelector(".k")), v: T(s.querySelector(".v"))})) : [];
  // version B: the thin lines above the other tabs (an open recall, recall data or a register that did not load), and what every row says closed
  const lines = panel ? [...panel.querySelectorAll(".fnd-line")].map(T) : [], rows = panel ? [...panel.querySelectorAll(".fnd.np")].map(r => ({t: T(r.querySelector(".t")), v: T(r.querySelector(".v")), fig: fig(r.querySelector(":scope > .fig, :scope > summary > .fig")),
    life: [...r.querySelectorAll(".life > span")].map(e => ({b: T(e.querySelector("em")), d: T(e.querySelector("s")), y: e.classList.contains("y"), g: parseFloat(e.style.flexGrow)}))})) : [];
  // the deep audit's reader gets the panel as lines (a line per block, ": " after a label, a space after any other element); the rules use text
  const read = !deep || !panel ? "" : (() => { const c = panel.cloneNode(true);
    // an icon that carries a yes or a no becomes a mark (a safety system the model lacks is listed crossed out, not left out)
    c.querySelectorAll("svg.i").forEach(e => { const u = e.querySelector("use"), m = {check: "✓", x: "✗", alert: "⚠", info: "ℹ"}[((u && u.getAttribute("href")) || "").replace(/^#i-/, "")];
      if (m) e.replaceWith(document.createTextNode(m + " ")); });
    c.querySelectorAll(".xrows > li > .xk:empty").forEach(e => { e.textContent = {ok: "✓", bad: "✗", warn: "!", unk: "?", info: "ℹ"}[e.parentElement.className] || ""; });   // the new look marks a row by a dot
    c.querySelectorAll("script,style,svg").forEach(e => e.remove());
    c.querySelectorAll("*").forEach(e => { const t = e.tagName, block = /^(DIV|P|LI|H[1-6]|DL|UL|OL|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TR|BR|SUMMARY|DETAILS|FIELDSET|LABEL)$/.test(t);
      if (t !== "DD") e.before(document.createTextNode(block || t === "DT" ? "\n" : " "));
      e.after(document.createTextNode(t === "DT" ? ": " : block || t === "DD" ? "\n" : " ")); });
    return c.textContent.split("\n").map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n"); })();
  return {cards, stats, lines, rows, asks: panel ? [...panel.querySelectorAll(".sm-q > li:not(.sm-lu)")].map(T) : [], text: T(panel), ms: typeof MSTATS !== "undefined" && !!MSTATS, imps: panel ? [...panel.querySelectorAll('button[data-kind="importer"]')].map(b => [b.dataset.copyfirst || "", b.dataset.copylabel || "מספר הרישוי"]) : [], ...(deep ? {read} : {})};   // ms: the monthly statistics were in when this tab was read
}
// the register a request asks, by its id: the page's own keys ("tech"), "model.wltp" for a model list, "other" for anything else; ".count" = only its row count
const regOf = u => { const id = (String(u).match(/resource_id=([0-9a-f-]{36})/) || [])[1], s = SETS.find(x => x.id === id), m = Object.keys(MODEL).find(k => MODEL[k] === id); return (s ? s.key : m ? "model." + m : "other") + (/[?&]limit=0(&|$)/.test(u) ? ".count" : ""); };
async function readPage(plate) {
  if (coolUntil > Date.now()) await sleep(coolUntil - Date.now());
  await slot(Number(OPTS.appslot || 16));
  const page = await ctx.newPage(); const perr = [], net = {n: 0, bad: [], failed: 0, fails: [], rows: {}, t0: Date.now(), ms: 0}, at = new Map();
  page.on("pageerror", e => perr.push(String(e).slice(0, 140).replace(/\d{6,8}/g, "<n>")));
  page.on("request", r => { if (/data\.gov\.il/.test(r.url())) { net.n++; at.set(r, Date.now()); HITS.push(Date.now()); } });
  const fell = (r, why) => net.over || net.fails.push(`${regOf(r.url())} ${((Date.now() - (at.get(r) || net.t0)) / 1000).toFixed(1)}s ${why}`);
  // 403/429/5xx = the ministry refused or failed; a request the browser reports as failed is usually an error answer without CORS headers (a numeric filter on a text column), which the app expects
  page.on("response", r => { if (!/data\.gov\.il/.test(r.url())) return; if (r.status() >= 400) fell(r.request(), "HTTP " + r.status()); if (r.status() === 403 || r.status() === 429 || r.status() >= 500) net.bad.push(r.status());
    // how many rows each register gave the page (the most of its answers), beside what it gives me: doubt()
    const k = regOf(r.url()); if (r.ok() && !k.endsWith(".count")) r.json().then(j => { const a = j && j.success && j.result && j.result.records; if (a) net.rows[k] = Math.max(net.rows[k] || 0, a.length); }).catch(() => {}); });
  page.on("requestfailed", r => { if (/data\.gov\.il/.test(r.url())) { net.failed++; fell(r, ((r.failure() || {}).errorText || "failed").replace(/^net::/, "")); } });
  try {
    await page.goto(BASE + "?plate=" + plate, {waitUntil: "domcontentloaded", timeout: 30000});
    await page.waitForFunction(() => document.querySelector("#out .id-card") || document.querySelector("#out .msg.edge"), null, {timeout: 50000});
    net.ms = Date.now() - net.t0;
    const edge = await page.evaluate(() => { const m = document.querySelector("#out .msg.edge"); return m ? m.textContent.replace(/\s+/g, " ").trim() : ""; });
    if (edge) return {edge: edge.replace(/\d[\d-]{3,}/g, "<plate>"), perr, net};   // 22.11 audit: 5-digit plates too (was 6+ characters)
    await page.waitForTimeout(1200);
    const head = await page.evaluate(() => {
      const T = el => (el ? el.textContent : "").replace(/\s+/g, " ").trim(), o = document.querySelector("#out");
      // version B: the fuel closes the grey line, a banner that led to the recalls tab is a row of the findings that leads there, and a "did not load"
      // message is an open row
      const last = T([...o.querySelectorAll(".id-sub > bdi")].pop()), fuel = ["חשמלי", "פלאג-אין", "היברידי", "דיזל", "גז טבעי", "גפ״מ", "בנזין"].includes(last) ? last : "";
      return {title: T(o.querySelector(".id-title")), sub: T(o.querySelector(".id-sub")), pills: [...o.querySelectorAll(".id-card .pill")].map(T), drive: T(o.querySelector(".id-card .pill.drive")) || fuel,
        facts4: [...o.querySelectorAll("dl.fx4 > div")].map(d => ({k: T(d.querySelector("dt")), v: T(d.querySelector("dd")), cls: d.className})),
        banners: [...o.querySelectorAll('.alert-banner, button.fnd[data-tab="recalls"]:not(.fnd-line)')].map(T), msgs: [...o.querySelectorAll(".side .msg, .side p.msg, .fnd-open[role=status]")].map(T),
        // the new look: the rows that lead to the recalls tab by their parts, the number on the drawn car, and the sentence of the picture a check is
        // shared as and of the PDF's cover (drawn on a canvas, so the page is asked for its words)
        toTab: [...o.querySelectorAll('button.fnd[data-tab="recalls"]:not(.fnd-line)')].map(b => ({k: b.classList.contains("bad") ? "bad" : "warn", t: T(b.querySelector(".t b")), w: T(b.querySelector(".stw"))})),
        plate: (T(o.querySelector(".id-card .big-pl b")) || T(o.querySelector(".id-card .mini-plate"))).replace(/\D/g, ""),
        plates: [...o.querySelectorAll(".chead .mini-plate, .id-card .big-pl b, .id-card .mini-plate")].map(e => T(e).replace(/\D/g, "")), hot: T(o.querySelector('.tabs [data-tab="recalls"] .hot')),
        pics: [false, true].map(cover => { try { return shareVerdict(current, shareRows(current, cover), cover)[1]; } catch { return ""; } }).filter(Boolean),
        errs: typeof current !== "undefined" && current && current.errs ? current.errs.map(s => s.key) : [],
        // what the page knows it lacks: registers (not the recall list when it is empty for every car, recallEmpty below), "model" = a model
        // list, "catalog" = the catalogue's recalls of the maker
        recallEmpty: !!(typeof current !== "undefined" && current && current.recallEmpty),
        lost: typeof current !== "undefined" && current ? [...(current.errs || []).map(s => s.key).filter(k => k !== "recall" || !current.recallEmpty), ...(current.modelErr ? ["model"] : []), ...(current.modelRecallsUnknown ? ["catalog"] : [])] : [], ownMirror: !!(typeof current !== "undefined" && current && current.ownMirror),
        got: typeof current !== "undefined" && current ? {"model.wltp": Object.keys(current.w || {}).length ? 1 : 0, "model.price": (current.priceRows || []).length} : {},   // the page holds a model's rows (they may come from our catalogue, not from the ministry)
        srcFoot: T(o.querySelector("#srcFoot")),
        // what a buyer who types a reading a little under the test's, and further under it, is told
        kmIn: typeof current !== "undefined" && current && current.km && typeof kmJudge === "function" ? [1, 400, 500, 501].filter(d => d < current.km).map(d => { const j = kmJudge(current, current.km - d) || {}; return [d, j.res || "", j.k || "", j.t || ""]; }) : null,
        // the button to the importer's recall page: what it puts on the clipboard, and what it calls it
        imps: [...o.querySelectorAll('button[data-kind="importer"]')].map(b => [b.dataset.copyfirst || "", b.dataset.copylabel || "מספר הרישוי"]),
        // the "checked" line above the tabs (a car without an open recall or a settlement): its state, title, text and the recalls it lists
        // the new look parts it into a title, a small line and a word of state: put back into the one sentence the checks read, "נבדק" in front of it
        // only where the row itself says it
        line: (l => l ? {state: l.dataset.line || "", said: ["b", "small", ".stw"].map(q => T(l.querySelector("summary " + q))), title: ((b, s, w) => !w ? b : w === "נבדק" ? `נבדק: ${b}${/הסדר פשרה/.test(s) ? " ואין הסדר פשרה" : ""}` : w === "לא עדכני" ? `${s}: ${b}` : w === "לברר" ? s
          : l.dataset.line === "warn" ? `ייתכן שהרכב נכלל ב${b}` : `${b} ${s}`)(T(l.querySelector("summary b")), T(l.querySelector("summary small")), T(l.querySelector("summary .stw"))), text: T(l),
          rlist: [...l.querySelectorAll(".rlist > li")].map(li => ({dim: li.classList.contains("dim"), time: T(li.querySelector("time")), pill: T(li.querySelector(".pill")), b: T(li.querySelector(":scope > b")), note: T(li.querySelector(":scope > .note"))})),
          rows: [...l.querySelectorAll(".ckl-rows > li")].map(li => `${["ok", "warn", "info"].find(k => li.classList.contains(k)) || "?"}: ${T(li.querySelector("b"))}`)} : null)(o.querySelector("details.ckl")),
        tabs: [...o.querySelectorAll(".tabs [data-tab]")].map(b => b.dataset.tab)};
    });
    // for a car with no open recall the page reads the recall list's row count, and one it could not read looks to it like the overnight reload
    // (an empty list): a request of that count that failed is a register that did not answer
    if (head.recallEmpty && net.fails.some(f => f.startsWith("recall.count "))) head.lost.push("recall");
    const tabs = {};
    for (const k of head.tabs) {
      await page.click(`.tabs [data-tab="${k}"]`);
      await page.waitForFunction(k => { const b = document.querySelector(`#tab-${k}`); return b && b.getAttribute("aria-selected") === "true"; }, k, {timeout: 5000}).catch(() => null);
      await page.waitForTimeout(k === "buy" ? 900 : 250);
      // the new look keeps what to ask the seller in the ready message, behind a button
      if (LOOK && k === "buy") await page.evaluate(() => { const b = document.querySelector('#tabpanel [data-bm="msg"][aria-expanded="false"]'); if (b) b.click(); });
      tabs[k] = await page.evaluate(collect, !!DEEP_OUT);
    }
    // the lists the page works its figures out from, as it loaded them (the live site's copy, or the checkout's): when each settlement ends, and the monthly statistics' rows
    // of the car's year, this model's apart. They are added up here a second time (stats.figures)
    const raw = await page.evaluate(() => { try { const v = current.v, y = Number(v.shnat_yitzur), byMk = typeof msFold === "function" && /makeOf\(m\.name\)/.test(String(msFold) + (typeof msStep === "function" ? msStep : "")), w1 = t => { const s = String(t || "").trim(), w = byMk ? s.replace(/^מרוטי /, "").split(/[\s-]+/)[0] : s.split(/\s+/)[0]; return byMk && {"אודי": "אאודי", "דאציה": "דאצ'יה"}[w] || w; }, nmOf = typeof msName === "function" ? msName : normModel, md = nmOf(v.kinuy_mishari), key = v.tozeret_cd + "|" + String(v.kinuy_mishari || "").trim().toUpperCase();
      const on = MSTATS ? Object.entries(MSTATS.m).filter(([, m]) => m.y[y]) : [], row = ([, m]) => m.y[y];
      return {stl: {to: SETTLEMENTS.map(x => x.until), all: SETTLEMENTS.map(x => ({t: x.t, b: x.b, cond: x.cond, st: x.st, until: x.until, low: !!x.low, rule: {...x, mk: x.mk.source, md: x.md ? x.md.source : ""}})), d: STL_DATE}, val: !MSTATS || !MSTATS.val ? 0 : (MSTATS.val.k || {})[Number(v.tozeret_cd) + "|" + String(v.kinuy_mishari || (current.w || {}).kinuy_mishari || "").trim().toUpperCase()] !== undefined ? 2 : 1, ms: MSTATS && {upd: MSTATS.updated, all: on.map(row), fold: md ? on.filter(([k, m]) => w1(m.name) === w1(v.tozeret_nm) && nmOf(k.slice(k.indexOf("|") + 1)) === md).map(row) : [], own: v.kinuy_mishari ? on.filter(([k]) => k === key).map(row)[0] || null : null}}; } catch { return null; } });
    return {head, tabs, perr, net, raw};
  } catch (e) { return {edge: "harness: " + e.message.slice(0, 120), perr, net}; }
  finally { net.over = true; await page.close().catch(() => {}); }   // what the closing cancels is no failure of the page
}

// the days left, in the page's words (the new look says "יומיים", and "יום" after ten)
const daysLeft = n => n === 0 ? "היום" : n === 1 ? "מחר" : `בעוד ${!LOOK ? `${n} ימים` : n === 2 ? "יומיים" : `${n} ${n <= 10 ? "ימים" : "יום"}`}`;

// the words for a car's settlements, by how many there are and which of them a court decided (its terms begin so)
const byCourt = (t, all) => (all || []).some(x => sp(x.t) === sp(t) && /^פסק דין/.test(x.cond));
const stlSay = (list, all) => { const n = list.length, v = list.filter(t => byCourt(t, all)).length, a = n - v;
  return `${n === 1 ? "הטבה" : `${n} הטבות`} ${!a ? v === 1 ? "לפי פסק דין" : "לפי פסקי דין" : `מהסדר${a === 1 ? "" : "י"} פשרה${!v ? "" : v === 1 ? " ומפסק דין" : " ומפסקי דין"}`}`; };

/* ---------- expectations from the raw rows (my own rules, written from the app's stated wording) ---------- */
const DEALER = /סוחר|יבואן/;
// a recall of the high-voltage battery (index.html HV_BATTERY: read on the 3,543 recalls of the catalogue, 19.12.2026; E-POWER, Nissan's hybrid, 28.12.2026)
const HV_BATT = /(?:סוללת|סוללה|בטריית|בטרייה|מצבר|מצברים)\s+(?:ה|ב)?(?:מתח\s+(?:ה)?גבוה|-?\s*HV\b)|תאי\s+(?:ה)?סוללה|בתאים של סוללת|סוללת\s+(?:ה)?הנעה|\bE-?\s?POWER\b/i;
// ownership order (20.10): the log gives months only and a month's transfers come in no set order, so within a month a dealer goes
// first and a private owner last, and in the latest month the register's current owner type goes last (the same kind first, else any
// fleet kind: the register and the log mix up company, leasing and rental). The current owner is the register's type when it names
// one, else the log's last record.
const ownK = t => DEALER.test(String(t || "")) ? "dealer" : kindOf(t);
const FLEET = ["company", "lease", "rental"];
const sameOwnK = (a, b) => a === b || FLEET.includes(a) && FLEET.includes(b);
function ordOwn(rows, cur) {
  if (!rows.length) return rows;
  const m = r => N(r.baalut_dt), last = Math.max(...rows.map(m)), ck = ownK(cur);
  let now = -1;
  if (ck !== "other") for (const same of [(a, b) => a === b, sameOwnK]) { rows.forEach((r, i) => { if (m(r) === last && same(ck, ownK(r.baalut))) now = i; }); if (now >= 0) break; }
  const rk = (r, i) => i === now ? 3 : ownK(r.baalut) === "dealer" ? 0 : ownK(r.baalut) === "private" ? 2 : 1;
  return rows.map((r, i) => [r, i]).sort((a, b) => m(a[0]) - m(b[0]) || rk(...a) - rk(...b) || a[1] - b[1]).map(x => x[0]);
}
// months held, written the way the page writes them
function spanText(mo) {
  if (mo < 1) return "פחות מחודש";
  const y = Math.floor(mo / 12), r = mo % 12, ms = ["", "חודש", "חודשיים"][r] || `${r} חודשים`, ys = ["", "שנה", "שנתיים"][y] || `${y} שנים`;
  return !y ? ms : !r ? ys : r <= 2 ? `${ys} ו${ms}` : `${ys} ו-${ms}`;
}
// EYE: what sixty pages read by eye brought (25.12.2026): a rental company that the log writes "החכר" once it has sold the car, the value's sentence by what the registers hold, what they lack
// beside "no red flags", the faults of the older recalls, the driver's own seat, an EU class said in words, the one written accident
const EYE = html.includes("const rentAsLease = D =>");
// EYE2: the next twenty pages (the same day): the service that comes by the months before the km, a car taught in, LPG, a used import's first registration, a commercial licence, where and how a
// recall is looked up, a recall of cars built later in the very month of the registration, and what may be asked of the seller
const EYE2 = html.includes("const svcTime = (D, info) =>");
const HALF2 = html.includes("const SV_HALF =");   // a Land Cruiser whose name was filed with a slip (LAND CRISER, LAND CRIUSER, CRUISER) has the Land Cruiser's interval since 28.12.2026
// the same finding in shorter words since the look's last round (27.12.2026): the service first, then why
const SLOW3 = html.includes("כי הרכב נוסע כ-${fmtN(D.kmPerYear)}"), SLOW2 = SLOW3 || html.includes("כי הרכב נוסע רק כ-");   // without «רק» since 28.12.2026: it stood beside «ק״מ גבוה מאוד»
// a struck-off taxi's number is dead while the car may drive under a new one, so its page speaks of the number, unless the register gives another reason than a sale (SEO thread's count of the registers, 27.12.2026)
const TAXI_GONE = html.includes("const exTaxi = D =>");
// and in the closed row, the opened one, the PDF, the comparison and the lists too, not only at the top (CEO thread, the same evening)
const TAXI_ROW = html.includes("goneW = taxi =>");
// the system of a recall, with the register's two misspelt names put right in every line that names it
const SYS_WORD = html.includes("const sysWord = x =>"), sysOfR = k => SYS_WORD && {"חשמל אליקטרוניקה ומיזוג": "חשמל, אלקטרוניקה ומיזוג", "מרכב ושילדה": "מרכב ושלדה"}[k] || k;
// EYE3: the last twenty (the same evening): a recall opened before the car was built, an empty weight in the total's place where the car's own is not known, a firm's car in the buying steps, a commercial
// car's missing history, a service the car has probably passed, a change of structure by the drive, the rims of buses, a driver's instruction that the recall list cut short
const EYE3 = html.includes("const recallOld = (r, year) =>");
const ONECH = html.includes("const modsBig = L =>");   // the page that names a change of structure only where no other mark says what was changed (28.12.2026)
const KM_IN = html.includes("const matchSay = (rows, m) =>");   // the page that asks about a reading a little under the test's (the same change, so a page without the question still rings)
// the closed row of a model's recall says first whether the car itself has an open one
const UNL_SUB = html.includes("אין ריקול פתוח לפי מספר רישוי. כדאי לבדוק מול היבואן") ? "אין ריקול פתוח לפי מספר רישוי. כדאי לבדוק מול היבואן" : "כדאי לבדוק מול היבואן";
// CHK4: "מה נבדק" has a row for every other warning of the page too, and so have the shared picture and the PDF's cover for a km figure typed wrong (the same evening)
const CHK4 = html.includes('of buildInsights(D)) if (i.level === "warn" && !i.priv && !LIC_'), HAS_ROW = t => !(CHK4 && /^הק״מ/.test(t)) && /טסט|ריקול|הסדר|פשרה|שינוי מבנה|גפ״מ/.test(t);
const kindOf = t => { t = String(t || ""); return /השכר/.test(t) && !(EYE && t.includes("החכר")) ? "rental" : /ליסינג|החכר|חכיר/.test(t) ? "lease" : /לנהיגה|לימוד|מונית|ממשל|סיור|תיור|הסעה/.test(t) ? "special" : /חברה|חברת|תאגיד/.test(t) ? "company" : /פרטי/.test(t) ? "private" : "other"; };
function pool(rows, R, opt = {}) {
  let rs = rows || [];
  const sd = String(R.sug_degem || "").trim().toUpperCase();
  if (sd && rs.some(r => !E(r.sug_degem))) rs = rs.filter(r => String(r.sug_degem || "").trim().toUpperCase() === sd);
  if (opt.filter) rs = rs.filter(opt.filter);
  const y = N(R.shnat_yitzur);
  let p = rs.filter(r => N(r.shnat_yitzur) === y);
  if (!p.length && rs.length) { const d = Math.min(...rs.map(r => isN(r.shnat_yitzur) ? Math.abs(N(r.shnat_yitzur) - y) : 99)); p = rs.filter(r => (isN(r.shnat_yitzur) ? Math.abs(N(r.shnat_yitzur) - y) : 99) === d); }
  const tr = nrm(R.ramat_gimur), t = tr ? p.filter(r => nrm(r.ramat_gimur) === tr) : [];
  return t.length ? t : p;
}
const vals = (rows, f, keep = v => !E(v)) => [...new Set(rows.map(r => r[f]).filter(keep).map(v => String(v).trim()))];
const posV = v => isN(v) && N(v) > 0;
const pickE = (...a) => a.find(x => !E(x));
const firstPosE = (...a) => a.find(posV);
const numS = x => { const d = String(x ?? "").replace(/[^\d.]/g, ""); return d ? String(Number(d)) : ""; };   // "1,798 סמ״ק" -> "1798"
// the licence as the app states its rule (index.html licState): days from local midnight; a licence that ended in the last 3 days is "lag", one whose
// last test is from 30 days before its end or later and at most 30 days old is "renew"; otherwise an ended licence is "bad"
function licMine(tokef, test, td) {
  const ex = toD(tokef); if (!ex) return null;
  const days = Math.round((ex - td) / 864e5), t = toD(test);
  const near = days < 0 && !!t && t >= new Date(ex.getFullYear(), ex.getMonth(), ex.getDate() - 30);
  const k = days >= 0 ? "ok" : near && t >= new Date(td.getFullYear(), td.getMonth(), td.getDate() - 30) ? "renew" : days >= -3 ? "lag" : "bad";
  return {k, days, ex, near};
}
// a new car renews its licence by the fee alone (index.html firstTest, 24.12.2026): a private car is first tested three years after it went on the road, two when
// the technical register gives a lease or rental origin or has no row for it; a taxi (a live public row), a commercial car and a used import keep the word
// "test". Months are counted from the on-road month to the licence's own, and a licence that ends two months before that anniversary or later needs the test.
// A car with a real test of its own already (tested early: 442 cars, 25.12.2026) keeps the word "test" too.
// NONE (25.12.2026): the licence that needs the first test still belongs to a car that had none, so it too reads "the licence"; a year and a month later a test was passed
// -> {fee: renewed without a test, next: the month of the licence that needs the first one ("" when the origin is unknown, or that licence is over), fleet, known}, or null when the word is "test"
const FIRST = html.includes("function firstTest("), NONE = html.includes("const RENEW_BY ="), usedR = R => /משומש/.test(String(R.mkoriut_nm || "") + String(R.sug_yevu || ""));
function feeMine(R, pubUse, L) {
  const road = ym(R.moed_aliya_lakvish); if (!FIRST || !L || !road || sdR(R) !== "P" || pubUse || usedR(R) || L.near || testMine(R)) return null;
  const fleet = /השכר|החכר/.test(String(R.mkoriut_nm || "")), need = (fleet || E(R.rishum_rishon_dt) ? 24 : 36) - 2, at = (L.ex.getFullYear() - road.getFullYear()) * 12 + L.ex.getMonth() - road.getMonth();
  const fee = at < need, known = fleet || !E(R.rishum_rishon_dt); if (!fee && !(NONE && at <= need + 12)) return null;
  return {fleet, known, fee, next: NONE && (!known || !fee && L.days < 0) ? "" : `${String(L.ex.getMonth() + 1).padStart(2, "0")}/${L.ex.getFullYear() + Math.max(0, Math.ceil((need - at) / 12))}`};
}
// what the registers leave out is said (index.html pastNote, wasPublic, noCode, firstOwner, ZIHUM_NOTE, 24.12.2026). The heavy register also holds light cars and tractors without a model
// code, and "יבוא אישי-משומש" in the origin field is how a car came, not who held it first
const SAID = html.includes("function pastNote("), TAXI = /(^|[^A-Z])TAXI/i, PAST = html.includes("const pastOff =");
const noCodeR = (X, R) => SAID && X.primary === "heavy" && !isTrailerR(R) && (posV(R.mishkal_kolel) ? N(R.mishkal_kolel) <= 3500 : /^(M1|T[1-5])$/i.test(String(R.tkina_EU || R.sug_rechev_EU_cd || "").trim()));
const firstR = R => { const t = String(R.mkoriut_nm || "").replace(/"/g, "").trim(); return SAID && /יבוא|משומש/.test(t) ? "" : t; };
// a car that had no test yet carries its registration day as the last test: no test date, as no km reading (kmMine)
const testMine = R => { const t = toD(R.mivchan_acharon_dt), near = d => !!d && Math.abs(t - d) < 60 * 864e5; return t && (!FIRST || usedR(R) || !near(toD(R.rishum_rishon_dt)) && !near(ym(R.moed_aliya_lakvish))) ? t : null; };
// the km at the last test (index.html kmAtTest): only from a test 60 days or more away from the first registration and the on-road month (a new
// car's delivery reading), the yearly pace from half a year on; a used personal import counts its years from mid production year
const monthsB = (a, b) => (b.getFullYear() - a.getFullYear()) * 12 + (b.getMonth() - a.getMonth()) + (b.getDate() - a.getDate()) / 30;
// how many times the km of all the cars of its year this model's cars have driven, from the monthly statistics' own rows (0: too few of them, or a year most of whose cars had no test)
function kmOfModel(raw, y) {
  if (!raw || y > kmLim(raw)) return 0;
  const add = (rows, f) => rows.reduce((a, r) => a + f(r), 0), mean = rows => { const k = rows.filter(r => r[2] != null), n = add(k, r => r[0]); return n ? add(k, r => r[2] * r[0]) / n : 0; };
  const big = l => add(l, r => r[0] + r[1]) >= 100, mine = big(raw.fold) ? raw.fold : raw.own && big([raw.own]) ? [raw.own] : [], all = mean(raw.all);
  return all ? Math.round(mean(mine) / 100) * 100 / all : 0;
}
function kmMine(R) {
  const km = posV(R.kilometer_test_aharon) ? N(R.kilometer_test_aharon) : null, t = toD(R.mivchan_acharon_dt);
  const used = /משומש/.test(String(R.mkoriut_nm || "") + String(R.sug_yevu || "")), road = ym(R.moed_aliya_lakvish), born = isN(R.shnat_yitzur) ? new Date(N(R.shnat_yitzur), 6, 1) : null;
  const near = d => !!d && Math.abs(t - d) < 60 * 864e5;
  if (!km) return {km: null, per: null};
  if (!t) return km >= 7e5 ? {km: null, per: null, odd: km} : {km: km >= 1000 ? km : null, per: null};
  if (!used && (near(toD(R.rishum_rishon_dt)) || near(road))) return {km: null, per: null};
  const start = used ? born : road || born, years = start && t > start ? monthsB(start, t) / 12 : 0;
  // a reading no car drives to (700,000 km, 100,000 a year, or under 100 km after two years) is a slip of the keyboard: said, and counted for nothing
  if (km >= 7e5 || years >= 0.5 && km / years >= 1e5 || years >= 2 && km < 100) return {km: null, per: null, odd: km, years};
  return {km, per: years >= 0.5 ? Math.round(km / years / 100) * 100 : null, years};
}
// the model rows the app reads (index.html ofType, rankRows, ownRow, towOf, listPrice), so a borrowed row or a tie between rows is expected, not a mismatch
const sdR = r => String(r.sug_degem || "").trim().toUpperCase();
const nkR = x => String(x || "").trim().toUpperCase();
const sameModelR = (r, v) => !E(v.kinuy_mishari) && nkR(r.kinuy_mishari) === nkR(v.kinuy_mishari) || !E(v.degem_nm) && nkR(r.degem_nm) === nkR(v.degem_nm);
function ofTypeR(rows, v) {
  const sd = sdR(v);
  if (sd && rows.some(r => sdR(r) === sd)) return rows.filter(r => sdR(r) === sd);
  if (!rows.some(sdR) || E(v.kinuy_mishari) && E(v.degem_nm)) return rows;
  const named = new Set(rows.filter(r => sameModelR(r, v)).map(sdR));
  return !sd && !named.size ? rows : rows.filter(r => !sdR(r) || named.has(sdR(r)));
}
function scoreR(r, v) {
  const n = s => String(s || "").trim().toLowerCase(), dy = Math.abs(N(r.shnat_yitzur) - N(v.shnat_yitzur));
  return (isNaN(dy) ? -50 : -dy * 10) + (n(r.sug_degem) && n(r.sug_degem) === n(v.sug_degem) ? 3 : 0) + (n(r.ramat_gimur) && n(r.ramat_gimur) === n(v.ramat_gimur) ? 5 : 0)
    + (n(r.kinuy_mishari) && n(r.kinuy_mishari) === n(v.kinuy_mishari) ? 2 : 0);
}
// ranked as the app ranks them; rows with the same score keep the ministry's order, which is not fixed, so "rev" ranks them the other way round
const rankR = (rows, v, rev) => rows.map((r, i) => [r, i, scoreR(r, v)]).sort((a, b) => b[2] - a[2] || (rev ? b[1] - a[1] : a[1] - b[1])).map(x => x[0]);
const topRows = (rows, v) => { if (!rows.length) return []; const s = rows.map(r => scoreR(r, v)), m = Math.max(...s); return rows.filter((_, i) => s[i] === m); };
const trimK = x => String(x ?? "").trim().toUpperCase().replace(/\s+/g, " ");
const trimOkR = (r, v) => E(v.ramat_gimur) || trimK(r.ramat_gimur) === trimK(v.ramat_gimur);
// the model list's flags (1 = fitted, 0 = not) and the name the specs tab gives each
const SYSTEMS_R = {abs_ind: "ABS", bakarat_yatzivut_ind: "בקרת יציבות", maarechet_ezer_labalam_ind: "מערכת עזר לבלימה", bakarat_stiya_menativ_ind: "התרעת סטייה מנתיב", bakarat_stiya_activ_s: "שמירה על נתיב",
  nitur_merhak_milfanim_ind: EYE3 ? "התרעת מרחק מלפנים" : "שמירת מרחק", zihuy_beshetah_nistar_ind: "ניטור שטח מת", bakarat_shyut_adaptivit_ind: "בקרת שיוט אדפטיבית", zihuy_holchey_regel_ind: "זיהוי הולכי רגל", blimat_hirum_lifnei_holhei_regel_ofanaim: "בלימה להולכי רגל ורוכבי אופניים",
  zihuy_rechev_do_galgali: "זיהוי דו-גלגלי", matzlemat_reverse_ind: "מצלמת רוורס", blima_otomatit_nesia_leahor: "בלימה אוטומטית ברוורס", hayshaney_lahatz_avir_batzmigim_ind: "חיישני לחץ אוויר", hayshaney_hagorot_ind: "חיישני חגורות",
  shlita_automatit_beorot_gvohim_ind: "אורות גבוהים אוטומטיים", teura_automatit_benesiya_kadima_ind: "תאורה אוטומטית", zihuy_tamrurey_tnua_ind: "זיהוי תמרורים", zihuy_matzav_hitkarvut_mesukenet_ind: "התרעת התקרבות מסוכנת",
  bakarat_mehirut_isa: "בקרת מהירות חכמה", hitnagshut_cad_shetah_met: "מניעת התנגשות צד"};
const EQUIP_R = {mazgan_ind: "מיזוג אוויר", halon_bagg_ind: "חלון גג", galgaley_sagsoget_kala_ind: "חישוקי סגסוגת", hege_koah_ind: "הגה כוח", mispar_halonot_hashmal: "חלונות חשמליים"};
const ownRowR = (r, v) => !!r && !E(r.shnat_yitzur) && N(r.shnat_yitzur) === N(v.shnat_yitzur) && trimOkR(r, v) && (!sdR(v) || !sdR(r) || sdR(r) === sdR(v));
// whose a borrowed row is, as a note names it (index.html rowAt)
const rowAtR = r => [!E(r.ramat_gimur) && "גרסה " + String(r.ramat_gimur).trim(), !E(r.shnat_yitzur) && "שנת " + String(r.shnat_yitzur).trim()].filter(Boolean).join(", ") || "דגם אחר";
const hasTowR = r => !!r && (posV(r.kosher_grira_im_blamim) || posV(r.kosher_grira_bli_blamim));
const towZeroR = r => isN(r.kosher_grira_im_blamim) && isN(r.kosher_grira_bli_blamim) && N(r.kosher_grira_im_blamim) === 0 && N(r.kosher_grira_bli_blamim) === 0;
function towOfR(ranked, v) {
  const y = N(v.shnat_yitzur), yr = ranked.filter(r => N(r.shnat_yitzur) === y), own = yr.find(r => ownRowR(r, v));
  if (own && (hasTowR(own) || towZeroR(own))) return {towRow: hasTowR(own) ? own : null, zeroTow: towZeroR(own) && y >= 2008};
  const t = yr.find(hasTowR); if (t) return {towRow: t, zeroTow: false};
  if (yr.some(towZeroR)) return {towRow: null, zeroTow: yr.every(towZeroR) && y >= 2008};
  return {towRow: ranked.find(r => hasTowR(r) && sameModelR(r, v)) || null, zeroTow: false};
}
// the list price: the car's year and trim, then its year, then its trim, then any row; within one of those the best ranked (ties: any of them)
function priceMine(rows, v) {
  const p = rows.filter(r => posV(r.mehir)), y = N(v.shnat_yitzur), trims = rows.some(r => !E(r.ramat_gimur));
  const sameT = r => !trims || trimOkR(r, v), sameY = r => N(r.shnat_yitzur) === y;
  for (const f of [r => sameY(r) && sameT(r), sameY, sameT, () => true]) { const c = p.filter(f); if (c.length) return topRows(c, v).map(r => ({r, own: sameY(r) && (!sdR(v) || !sdR(r) || sdR(r) === sdR(v))})); }
  return [];
}
// the importer shown in the specs: the price row's, else the best ranked row that names one
function importerMine(rows, v) {
  const cand = priceMine(rows, v), withImp = topRows(rows.filter(r => !E(r.shem_yevuan)), v).map(r => nameR(r.shem_yevuan));
  if (!cand.length) return withImp.length ? withImp : [""];
  return [...new Set(cand.flatMap(x => !E(x.r.shem_yevuan) ? [nameR(x.r.shem_yevuan)] : withImp.length ? withImp : [""]))];
}
// a trailer (index.html isTrailer): the heavy register keeps trailers of every weight, from 500 kg up ("גרור נתמך", EU class O1 to O4; deep audit 12/2026)
// the kind of a vehicle that is no car, by the EU class or by the kind's name, whichever register wrote it (the page's own words for it came on 25.12.2026)
const KINDS = html.includes("const isBig = D =>"), euR = R => sp(R.tkina_EU || R.sug_rechev_EU_cd || "").toUpperCase(), typeR = R => ` ${sp(R.kvutzat_sug_rechev || "")} ${KINDS ? sp(R.sug_rechev_nm || "") : ""}`;
// a small four-wheeled car the two-wheelers' register holds, by the page's own word for it; and the sign of an abbreviation, which the register types after the text's last word
const MINI = html.includes("const isMini = D =>"), miniR = R => MINI && (euR(R) === "L7" || sp(R.sug_rechev_nm || "") === "רכב זעיר");
const SIGNS = html.includes("const signBack = x =>"), signR = x => !SIGNS ? sp(x || "") : sp(x || "").split("@").join('"').split(/([\s/])/).map(w => ({'זעצ': "זע״צ", 'גפמ': "גפ״מ", 'גטד': "גט״ד", 'בע': "ב״ע", ...(EYE3 ? {'צבורי': "ציבורי"} : {})})[w.split('"').join("")] || w).join("").replace(/^([^"]+)"$/, "$1");
const isTrailerR = R => / (?:גרור|נגרר|נתמך)/.test(typeR(R)) || /גרור|נגרר/.test(String(R.kvutzat_sug_rechev || "")) || (KINDS ? euR(R)[0] === "O" && euR(R).length === 2 : /^O[1-4]$/.test(euR(R)));
const kindR = (X, R) => isTrailerR(R) ? "trailer" : X.primary === "moto" || KINDS && (euR(R)[0] === "L" && euR(R).length === 2 || / (?:תלת |משא )?(?:אופנוע|קטנוע)/.test(typeR(R))) ? "two-wheeler"
  : KINDS && (/ (?:טרקטור|טרקטורון|רכב מדברי)/.test(typeR(R)) || EYE && /^T\d$/.test(euR(R))) ? "quad" : X.primary === "heavy" || KINDS && ["M2", "M3", "N2", "N3", "T1", "T2", "T3", "T4", "T5"].includes(euR(R)) ? "heavy" : "car";
// the registration's towing-hook field, whatever its name
const hookOf = R => { const h = Object.entries(R).find(([k, x]) => /grira|gerira|vav/i.test(k) && !/kosher_grira/i.test(k) && !E(x)); return h ? {k: h[0], text: String(h[1]).trim(), none: /^(0|לא|אין|ללא)$|ללא|אין|לא מותקן/.test(String(h[1]).trim())} : null; };
// the model recall list (index.html recallReach, matchModelRecalls, learnedRecalls): build years, the per-car list's reach and its model links
const ABSENT_YEARS = Number((html.match(/const REC_ABSENT_YEARS\s*=\s*(\d+)/) || [])[1] || 3);
const recYear = x => { const m = String(x || "").match(/(19|20)\d{2}/); return m ? +m[0] : null; };
const recKey = r => [String(r.TEUR_TAKALA || "").replace(/\s+/g, " ").trim() || "#" + r.RECALL_ID, r.BUILD_BEGIN_A || "", r.BUILD_END_A || ""].join("|");
const linkKeyR = v => String(v.kinuy_mishari || v.degem_nm || "").trim().toUpperCase().replace(/\s+/g, " ") + "|" + (Number(v.shnat_yitzur) || "");

// what a finding is to whoever reads the page: to look into (bad, warn), fine (ok), or a fact by itself (info). A finding no line here knows has no check of its own
const FIND_K = [["bad", /^(?:הטסט|הרישיון) לא בתוקף$/], ["warn", /^הרכב לא (?:פעיל|מופיע כרגע במאגר הרכבים)$|^הרכב רשום במאגר הרכב הציבורי \(|^לא ברור אם (?:הטסט|הרישיון) חודש$|^(?:הטסט|הטסט הראשון|חידוש הרישיון) מתקרב$|^ק״מ גבוה (?:מאוד )?ביחס|^(?:לפחות )?(?:\d+ בעלים|יד \S+)|^היה רכב השכרה$|^הרכב רשום כעת על חברת השכרה$|^בוצע שינוי מבנה$|^הותקנה מערכת גפ״מ$|^ייתכן שהרכב (?:היה מונית|שימש כרכב ציבורי)$|^הק״מ שנרשם בטסט לא סביר$|^התחיל את דרכו כ(?!רכב (?:ליסינג|חברה)$)/],
  ["ok", /^ק״מ סביר ביחס|^אבזור בטיחות מתקדם$/], ["info", /^ק״מ נמוך ביחס|^ק״מ סביר לדגם הזה$|^היה רכב ליסינג$|^כנראה נמכר כיד 2, 0 ק״מ$|^נרשם לזמן קצר על חברת ליסינג$|^הרכב רשום כעת על (?:סוחר|חברה|חברת ליסינג)$|^היה אצל סוחר$|^החליף בעלים לאחרונה$|^התחיל את דרכו כרכב (?:ליסינג|חברה)$|^הצבע שונה$|^מידת הצמיגים שונתה$|^יבוא אישי$|^(?:גרור|רכב כבד|רכב בלי קוד דגם): מידע חלקי$|^רכב בן \d+$|^טיפול תקופתי: /]];
// the company-car benefit's own table, as the licence fee's: the page's figures of the year, the sum worked out here
const USAGE_R = (() => { const o = {}, t = html.slice(html.indexOf("const USAGE = {")).slice(0, 200); for (const [, k, v] of t.matchAll(/(\w+): ?([\d.]+)/g)) o[k] = Number(v); return o; })();
const CPI_R = (() => { const o = {}, i = html.indexOf("const CPI = {"); for (const [, k, v] of html.slice(i, html.indexOf("}", i)).matchAll(/(\d{4}):\s*(-?[\d.]+)/g)) o[k] = Number(v); return o; })();
const fmt = n => Number(n).toLocaleString("en-US");
const STAT = {}; const MIS = []; const NOTES = []; const MAKEPAIRS = new Map(); const STLS = []; const AMBIG = [];
function check(c, field, ok, shown, expected, evidence, quiet) {
  STAT[field] ||= {n: 0, bad: 0, cases: [], quiet: !!quiet}; STAT[field].n++;
  if (ok) return;
  STAT[field].bad++;
  if (quiet) return;   // a personal fact (the disability tag): only the totals are printed
  STAT[field].cases.push(c.id);
  // the tag stays out of the other checks' lines too: they list the findings, the pills and the transfer check's rows by name
  const pub = t => String(t).replace(/(?:(?:bad|warn):)?(?:(?:לרכב יש|יש לרכב) תג חניה לנכה(?:\. [^|\/]*|, שצריך[^|\/]*)?|תג נכה)(?: [|\/·] |, )?/g, "");
  const line = `MISMATCH ${c.id} ${mask(c.plate)} | ${field} | shown="${pub(shown).slice(0, 140)}" | expected="${pub(expected).slice(0, 140)}"${evidence ? " | evidence: " + pub(evidence).slice(0, 260) : ""}`;
  MIS.push(line); console.log(line);
}
// makers' own names as the register writes them in front of a model ("TOYOTA COROLLA", "LEXUS NX350H"): the title says the maker in Hebrew
const LATIN_MAKER = /^(?:TOYOTA|LEXUS|MAZDA|HONDA|NISSAN|SUBARU|SUZUKI|MITSUBISHI|ISUZU|HYUNDAI|KIA|AUDI|BMW|MERCEDES(?:-BENZ)?|VOLKSWAGEN|VW|SKODA|SEAT|CUPRA|PORSCHE|MINI|SMART|OPEL|FORD|FIAT|JEEP|VOLVO|JAGUAR|RENAULT|DACIA|PEUGEOT|CITROEN|DS|CHEVROLET|GMC|TESLA|POLESTAR|BYD|MG|GEELY|CHERY|JAECOO|ZEEKR|LYNK|SSANGYONG|KGM|MAXUS|SERES|ORA|OMODA|LEAPMOTOR|DEEPAL|VOYAH|AIWAYS|FORTHING|NETA|GENESIS|INFINITI|CADILLAC|CHRYSLER|DODGE|SAAB|MASERATI|IVECO|ALFA|DAIHATSU|DAEWOO|LANCIA|ABARTH)$/;
const LATIN = {BMW: "ב מ וו", BYD: "בי ווי די", JAC: "ג'אק", DFSK: "די.אף.אס.קיי", GAC: "גי.איי.סי", LEVC: "אל אי וי סי", DS: "די אס", XEV: "אקס אי וי", XPENG: "אקספנג", KGM: "קיי ג'י מובילי", JAECOO: "ג'אקו", GMC: "ג'י.אמ.סי|ג'י.אם.סי|גמס", MG: "מ.ג'י", KYMCO: "קואנג יאנג"};
const letters = s => String(s || "").replace(/[^\p{L}\p{N}]/gu, "").toUpperCase().replace(/יי/g, "י").replace(/אא/g, "א");
const saidAs = mk => (LATIN[sp(mk).toUpperCase()] || mk).split("|");
const makeFits = (mk, reg) => { const w = sp(reg).split(" "); return saidAs(mk).some(x => w.some((_, i) => letters(w.slice(i).join("")).startsWith(letters(x))) || w.length === 1 && letters(w[0]).length > 3 && letters(x).startsWith(letters(w[0]))); };
const MS_T = /^(?:איך הדגם הזה מחזיק|הדגם הזה מול הממוצע)$/;   // the model's own card: its name of today, and in the new look
const cardOf = (P, tab, re) => (P.tabs[tab] || {cards: []}).cards.find(c => re.test(c.title));
const factOf = (P, tab, re, label) => { const c = cardOf(P, tab, re); const f = c && c.facts.find(([k]) => k === label); return f ? f[1] : ""; };

function compare(c, X, P) {
  const R = X.R, v = R, y = N(R.shnat_yitzur), cancelled = X.cancelled, exTaxi = TAXI_GONE && cancelled && (/^1(2[0-4]|50)$/.test(sp(R.sug_rechev_cd ?? "")) || /מונית/.test(R.sug_rechev_nm || "")) && /^$|לפני מכירה/.test(sp(R.bitul_nm ?? "")), GONE = exTaxi ? "המספר הזה בוטל" : "הרכב ירד מהכביש", GONE_W = exTaxi && TAXI_ROW ? "המספר בוטל" : "ירד מהכביש", inactive = /^inactive/.test(X.primary || ""), hold = X.hold, imp = (X.sets.import || []).length > 0;
  const now = new Date(), td = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const W = pool(X.wltp, R), PR = pool(X.price, R, {filter: r => posV(r.mehir)});
  const MT = ofTypeR(X.wltp || [], R), W0 = topRows(MT, R), Ws = W0.length ? W0 : [{}];   // the rows the app can read as the car's model row
  const spec = l => factOf(P, "specs", /^הרכב$/, l) || factOf(P, "specs", /^מנוע והנעה$/, l) || factOf(P, "specs", /^משקלים וצמיגים$/, l) || factOf(P, "specs", /^בטיחות$/, l) || factOf(P, "specs", /^סביבה$/, l) || factOf(P, "specs", /^מידות$/, l) || factOf(P, "specs", /^מידות$/, l.replace(/^מרחק /, ""));   // (on a drawn car the wheelbase is only "between the axles")
  const inSet = (shown, set, f = x => sp(x)) => set.map(f).includes(f(shown));
  // one expected value per row the app can read as its model row: shown must be one of them ("" = not shown)
  const oneOf = (field, shown, exps, norm = sp, ev = "") => { const e = [...new Set(exps.map(x => x === undefined || x === null || E(x) ? "" : norm(x)))];
    check(c, field, e.includes(norm(shown || "")), shown, e.map(x => x || "(not shown)").join(" / "), ev); };
  const ins = (cardOf(P, "overview", /^מידע חשוב/) || {items: []}).items;
  const openIds = [...new Set((X.sets.recall || []).map(r => String(r.RECALL_ID ?? "").trim()))];   // a recall listed twice for one plate is one recall
  const FC = cardOf(P, "overview", /^מידע חשוב/) || {items: [], finds: [], tells: [], text: ""}, flag = k => String(R[k] ?? "").trim() === "1",
    saidCh = ONECH && ["gapam_ind", "shnui_zeva_ind", "shinui_zmig_ind"].some(flag), structR = flag("shinui_mivne_ind") && !saidCh, bigCh = !ONECH || structR || flag("gapam_ind");   // the register sets "structure" beside every other change
  // what a finding says under its title
  const tell = t => sp(FX ? (FC.finds.find(f => f.t === t) || {p: ""}).p : (i => i < 0 ? "" : FC.text.slice(i + t.length, i + t.length + 600))(FC.text.indexOf(t)));
  { const off = FC.finds.filter(f => { const at = f.s ? f.p.indexOf(f.s) : -1; return at < 0 || !/^(?:$|[.,:](?!\d))/.test(f.p.slice(at + f.s.length)); });
    if (FC.finds.length) check(c, "insight.closed_line", !off.length, off.map(f => `${f.t}: ${f.s || "(empty)"}`).join(" | ").slice(0, 200), off.map(f => f.p.slice(0, 90)).join(" | ").slice(0, 200) || "(a part of the opened text)", ""); }
  const LIC = cancelled || X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td), licSay = (L, fee) => L.k === "ok" ? `${fee ? "הרישיון" : "טסט"} בתוקף עד ${fd(R.tokef_dt)}` : L.k === "bad" ? `${fee ? "הרישיון" : "הטסט"} פג ב-${fd(R.tokef_dt)}` : L.k === "lag" ? `${fee ? "הרישיון" : "הטסט"} פג ב-${fd(R.tokef_dt)} לפי המאגר, ייתכן שכבר חודש`
    : `נמצא טסט מ-${fd(R.mivchan_acharon_dt)}, אבל במאגר התוקף לא חודש (פג ב-${fd(R.tokef_dt)})`;
  const hzR = (X.catMeta || {}).recHz || {}, reachTo = hzR.id && hzR.max > hzR.id && hzR.d ? fd(hzR.d) : "";   // how far the per-car recall list runs, while it lags the recall list
  let recRow = {must: false, may: false};   // a row to ask the importer about, in the checks and the transfer check: when it has to stand there, and when it may
  // identity
  check(c, "identity.year", sp(spec("שנת ייצור")) === sp(R.shnat_yitzur || ""), spec("שנת ייצור"), R.shnat_yitzur || "", "");
  const mk = spec("יצרן"); MAKEPAIRS.set(`${sp(R.tozeret_nm)} -> ${mk}`, (MAKEPAIRS.get(`${sp(R.tozeret_nm)} -> ${mk}`) || 0) + 1);
  // and it is the register's own maker: by its words, or one of the names the page writes in Latin letters. Cars alone: the 333 names of the models' register all
  // pass (24.12.2026), the spellings of the motorcycles' and the heavy vehicles' registers were not tried
  const cutNm = X.primary === "inactive2" ? sp(((X.sets.inactive2 || [])[0] || {}).tozeret_nm) : "", wholeNm = uncut(cutNm), same = wholeNm ? saidAs(mk).some(x => letters(x) === letters(wholeNm)) : makeFits(mk, R.tozeret_nm) || X.primary === "inactive2" && saidAs(mk).some(x => letters(x).startsWith(letters(R.tozeret_nm)));
  check(c, "identity.make", E(R.tozeret_nm) || !E(mk) && (!/^(active|inactive)/.test(X.primary || "") || same), mk, R.tozeret_nm, wholeNm ? `cut in the register: ${cutNm}` : "");
  // the car's name at the top carries the maker whenever the register names one (26.10: a card titled "EX5" alone)
  check(c, "identity.title_make", E(R.tozeret_nm) || !E(mk) && sp(P.head.title).toUpperCase().includes(sp(mk).toUpperCase()), P.head.title, `${mk || "(maker missing)"} in the title`, `tozeret_nm=${R.tozeret_nm || ""}`);
  oneOf("identity.model", spec("דגם"), Ws.map(w => pickE(R.kinuy_mishari, w.kinuy_mishari, R.degem_nm)), sp, `kinuy=${R.kinuy_mishari || ""} degem_nm=${R.degem_nm || ""}`);
  // and every word of the model's name when the register writes it in Latin letters (12/2026: ZEEKR 001 was titled "ZEEKR"). The maker's own name in
  // front, a drive word and a hybrid word may be missing or said in Hebrew; a name with Hebrew letters is an old one, cut and coded, and is tidied freely.
  // The page also mends slips of typing (PICANT0, .SIRION, JAECOO8), so both sides are read without spaces and signs, and a zero as the letter O
  { const flat = x => x.replace(/[^A-Z0-9]/g, "").replace(/0/g, "O"), T = flat(sp(P.head.title).toUpperCase()), names = [...new Set(Ws.map(w => sp(pickE(R.kinuy_mishari, w.kinuy_mishari, R.degem_nm)).toUpperCase()))];
    const words = n => n.replace(/^(?:MAZDA|FIAT|ALFA|POLESTAR|LYNK ?CO)(?=\d)|^(?:LYNK ?CO|ALFA ROMEO|LAND ?ROVER|HUMMER|LINCOLN) /, "").split(" ").filter((x, i, l) => !(i === 0 && l.length > 1 && LATIN_MAKER.test(x))).map(x => flat(x.replace(/^(?:M?X|S|E)-?D(?:RIVE|RVIE|EIVE|IRVE|IVE)(?=\d|$)|^(?:4MATIC|P?HEV|HYBRID|HSD|PLUG-IN)$/, ""))).filter(Boolean);
    check(c, "identity.title_model", names.some(n => /[א-ת]/.test(n) || words(n).every(x => T.includes(x))), P.head.title, `${names.join(" / ")} in the title`, ""); }
  check(c, "identity.trim", sp(spec("רמת גימור")) === sp(R.ramat_gimur || ""), spec("רמת גימור"), R.ramat_gimur || "(not shown: the register has none)", "");   // the register's own trim only
  check(c, "identity.colour", sp(spec("צבע")) === sp(R.tzeva_rechev || ""), spec("צבע"), R.tzeva_rechev || "", "");
  oneOf("identity.fuel", spec("דלק"), Ws.map(w => SIGNS && !E(R.sug_delek_nm) ? signR(R.sug_delek_nm) : fuelR(pickE(R.sug_delek_nm, w.delek_nm))));
  oneOf("identity.engine_cc", spec("נפח מנוע"), Ws.map(w => evR(pickE(R.sug_delek_nm, w.delek_nm)) ? "" : firstPosE(R.nefach_manoa, w.nefah_manoa)), numS);
  // "לא ידוע" is no fuel (deep audit 12/2026: a trailer of 2001 read "בנזין"), and only a petrol fuel gets the petrol pill
  { const unk = x => /לא ידוע/.test(String(x || "")) ? "" : String(x || ""), reg = unk(R.sug_delek_nm), Wd = [...W, ...W0], tech = vals(Wd, "technologiat_hanaa_nm").join(" ").toUpperCase(), fuel = reg || vals(Wd, "delek_nm").map(unk).filter(Boolean).join(" ");
    const exp = new Set();
    if (/^חשמל$/.test(reg.trim()) || (!reg && /חשמל/.test(fuel) && !/בנזין|דיזל/.test(fuel))) exp.add("חשמלי");
    // 22.11 (index.html driveType, product ce2109e1): the model's technology decides when it is there; the register writes חשמל/בנזין for a
    // regular hybrid too (deep audit 19.11, CR-Z 2012), so that fuel means plug-in only when the model row names no technology
    else if (/PLUG|פלאג|נטען/.test(tech) || (!tech.trim() && /חשמל\//.test(reg))) exp.add("פלאג-אין");
    else if (/היברידי/.test(tech) || /חשמל\//.test(reg)) exp.add("היברידי");
    else if (/דיזל|סולר/.test(fuel)) exp.add("דיזל");
    else if (/טבעי|דחוס/.test(fuel)) exp.add("גז טבעי");   // compressed natural gas is not LPG (deep audit 12/2026, a city bus)
    else if (/גפ"?מ|גז/.test(fuel)) exp.add("גפ״מ");
    else if (/בנזין/.test(fuel)) exp.add("בנזין");
    if (/היברידי/.test(tech) && /PLUG|פלאג/.test(tech)) { exp.add("היברידי"); exp.add("פלאג-אין"); }
    if (/חשמלי/.test(tech) && !/PLUG|פלאג|היברידי/.test(tech)) exp.add("חשמלי");
    check(c, "identity.drive_pill", exp.size ? exp.has(P.head.drive) : !P.head.drive, P.head.drive, [...exp].join(" / "), `sug_delek_nm=${reg} tech=${vals(Wd, "technologiat_hanaa_nm").join("|")}`); }
  { const card = P.tabs.specs.cards.find(x => x.title === "מספרי זיהוי"), vin = card ? card.text : "", want = String([R.misgeret, R.mispar_shilda, R.shilda].find(x => !E(x)) || "");
    // the card's text comes with its white space collapsed (T), so the register's value is compared the same way; the evidence describes it without printing it
    const w1 = want.replace(/\s+/g, " ").trim(), shape = s => `${s.trim().length} chars${/\s/.test(s.trim()) ? ", inner spaces" : ""}${/[a-z]/.test(s) ? ", lower case" : ""}${/[^A-Za-z0-9\s]/.test(s) ? ", other signs" : ""}`;
    if (w1 && w1 !== want.trim()) NOTES.push(`${c.id}: the register writes the VIN with runs of white space (${shape(want)}), compared with them collapsed as a page shows them`);
    check(c, "identity.vin", !w1 || vin.includes(w1), "(vin hidden)", "(vin hidden)", w1 ? `register VIN (${shape(want)}) not found in the card${!card ? " (no ID card)" : /מספר שלדה/.test(vin) ? "" : " (the card shows no VIN)"}` : ""); }
  { const card = P.tabs.specs.cards.find(x => x.title === "מספרי זיהוי"), t = card ? card.text : "", en = sp(R.mispar_manoa);   // compared, never printed
    check(c, "identity.engine_number", en ? t.includes("מספר מנוע" + en) || t.includes("מספר מנוע " + en) : !/מספר מנוע/.test(t), "(number hidden)", en ? "(the register's number)" : "(none: the register has no number)", `${en.length} characters in the register${/מספר מנוע/.test(t) ? "" : ", no such line on the page"}`);
    check(c, "identity.plate_card", Number(dig((t.match(/מספר רישוי ?([\d-]+)/) || [])[1])) === Number(dig(c.plate)), "(number hidden)", "(number hidden)", ""); }
  // status: which register is the car, and the public register's hold
  const fact4 = k => (P.head.facts4.find(f => f.k === k) || {v: ""}).v, pills = FX ? P.head.facts4.map(f => `${f.k} ${f.v}`).join(" | ") + " || " + ins.join(" | ").slice(0, 80) : P.head.pills.join(" | "), regs = `primary=${X.primary} registers=${X.mains.join(",")}${X.lent.size ? " lent=" + [...X.lent].join(",") : ""}`;
  // version B has no pills: a status is a row of the findings, and "off the road" is the banner alone
  // the new look: the year opens the line under the name
  if (FX) { const yr = LOOK ? (P.head.sub.match(/^שנת (\d{4})(?=,|$)/) || [])[1] || "" : fact4("שנה"); check(c, "identity.year_fact", sp(yr) === sp(R.shnat_yitzur || ""), yr, R.shnat_yitzur || "(not shown)", ""); }
  // the whole line, with nothing hanging after its last part, and the number on the drawn car
  if (LOOK) { const exS = [E(R.shnat_yitzur) ? "" : "שנת " + sp(R.shnat_yitzur), E(R.ramat_gimur) ? "" : sp(R.ramat_gimur), E(R.tzeva_rechev) ? "" : sp(R.tzeva_rechev), P.head.drive].filter(Boolean).join(", ");
    check(c, "identity.sub_line", sp(P.head.sub) === exS, P.head.sub, exS || "(nothing)", "");
    check(c, "identity.plate_shown", [P.head.plate, ...P.head.plates].every(x => N(x) === N(c.plate)), "(number hidden)", "(number hidden)", P.head.plate ? `${P.head.plates.length} places, ${P.head.plate.length} digits in the first` : "(no number shown)"); }
  if (!FX) { const exS = [R.ramat_gimur, R.tzeva_rechev].filter(x => !E(x)).map(sp).join(" · "); check(c, "identity.sub_line", sp(P.head.sub) === exS, P.head.sub || "(nothing)", exS || "(nothing)", ""); }
  check(c, "status.inactive_pill", inactive === (FX ? ins.includes("הרכב לא פעיל") : P.head.pills.includes("לא פעיל")), pills, inactive ? "לא פעיל" : "(not said to be inactive)", regs);
  check(c, "status.cancel_pill", (FX || cancelled === P.head.pills.includes("ירד מהכביש")) && cancelled === P.head.banners.some(b => b.includes(GONE)) && (!exTaxi || P.head.banners.some(b => b.includes("ייתכן שהרכב נוסע היום עם מספר אחר") && !/אינו יכול לנסוע/.test(b))), pills + " || " + P.head.banners.join(" | ").slice(0, 80), cancelled ? "pill+banner ירד מהכביש" : "(none)", regs + (X.gone ? " public=permanent" : ""));
  { const pub = (X.sets.public || [])[0], st = pub ? `public bitul_cd=${pub.bitul_cd ?? ""} bitul_nm=${pub.bitul_nm || ""}` : "no public row";
    if (!FX) check(c, "status.hold_pill", hold ? P.head.pills.includes(hold.status) : !P.head.pills.some(p => /^הרישיון מופקד$|^הורד מהכביש/.test(p)), pills, hold ? hold.status : "(no hold pill)", `${regs}; ${st}`);
    check(c, "status.hold_insight", hold ? ins.includes(hold.status) : !ins.some(t => /^הרישיון מופקד$|^הורד מהכביש/.test(t)), ins.join(" | ").slice(0, 120), hold ? hold.status : "(none)", st);
    // and under it the register's own words with the day they hold from
    if (hold) { const t = sp((cardOf(P, "overview", /^מידע חשוב/) || {}).text), ex = `רשום "${sp(pub.bitul_nm || hold.status)}"${E(pub.bitul_dt) ? "" : " מ-" + fd(pub.bitul_dt)}`;
      check(c, "status.hold_date", t.includes(ex + "."), (t.match(/רשום "[^"]*"[^.]{0,20}/) || ["(not said)"])[0], ex, st);
      if (EYE && !cancelled) { const at = t.lastIndexOf(ex + "."), af = at < 0 ? "" : t.slice(at + ex.length, at + ex.length + 200), say = af.startsWith(". הרכב לא בוטל.") ? "not cancelled" : af.startsWith(". זה מצב זמני, ולא ביטול של הרכב.") ? "for a while" : "(neither)", ask = af.includes("דוח השמאי"), b = (P.tabs.buy || {}).text || "";
        check(c, "status.hold_say", say === (hold.crash ? "not cancelled" : hold.temp ? "for a while" : "(neither)") && ask === !!hold.crash && b.includes("מה נפגע בתאונה") === !!hold.crash && b.includes("תאונות אחרות") === !!hold.crash, `${say}${ask ? ", the assessor's report" : ""}`, hold.crash ? "not cancelled, the assessor's report, and the accident among the questions" : hold.temp ? "for a while" : "(neither)", st); } } }
  { const want = imp ? String(X.sets.import[0].sug_yevu || "יבוא אישי").replace(/-/g, " · ") : "", got = P.head.pills.filter(p => /יבוא/.test(p));
    if (SAID && imp) { const t = ((cardOf(P, "overview", /^מידע חשוב/) || {}).text || ""), said = /יובא ביבוא אישי כרכב משומש/.test(t); if (/יובא ביבוא אישי/.test(t)) check(c, "status.import_used", said === usedR(R), said ? "imported used" : "imported new", usedR(R) ? "imported used" : "imported new", `sug_yevu=${R.sug_yevu || ""} mkoriut_nm=${R.mkoriut_nm || ""}`); }
    if (FX) check(c, "status.import_pill", imp === ins.includes("יבוא אישי"), ins.join(" | ").slice(0, 120), imp ? "יבוא אישי" : "(none)", `in import dataset: ${imp}; ${regs}`);   // its kind is checked in "סוג יבוא"
    else { check(c, "status.import_pill", imp ? got.includes(want) : !got.length, got.join(" | ") || "(none)", want || "(no import pill)", `in import dataset: ${imp}; ${regs}`);
      check(c, "insight.import", ins.includes("יבוא אישי") === imp, ins.includes("יבוא אישי") ? "יבוא אישי" : "(no such finding)", imp ? "יבוא אישי" : "(none)", regs); } }
  // 12.11 (full review F1, F2, F7; deep audit 2.11 c086 c099 c048 c053 c056 c060 c064 c066 c001 c025 c043): guards the daily check counts before
  // the 22.11 fixes ship; they sit in site-data-truth.mjs SOFT until then
  const recUnknown = P.head.msgs.some(t => /מידע על ריקולים לא זמין/.test(t));
  // F1: an active car the public register also holds (a taxi, a bus, a driving-school car) says so on the page, beside the private owner line; so do a
  // heavy one beside it and a vehicle found in the public register alone (deep audit 12/2026: a minibus and a Sprinter with "no red flags"), and a bus
  // of the heavy register that borrows its dates from its public row (deep audit 12/2026: three buses with "no red flags"; sameCar never holds there)
  const pubRow = (X.sets.public || [])[0], topRow = X.primary && (X.sets[X.primary] || [])[0];
  const pubMainR = X.primary === "public" || X.lent.has("public");
  const pubUse = !!pubRow && !(pubSt(pubRow) || {}).gone && (pubMainR || /^(active|heavy)$/.test(X.primary || "") && sameCarR(topRow, pubRow));
  const pubType = pubUse ? signR(pubRow.sug_rechev_nm || R.sug_rechev_nm || "רכב ציבורי") : "";
  { const said = ins.map(t => t.match(/^הרכב רשום במאגר הרכב הציבורי \((.+)\)$/)).find(Boolean);
    if (SIGNS && said) check(c, "status.public_kind", sp(said[1]) === pubType, sp(said[1]), pubType || "(not public)", `public sug_rechev_nm=${pubRow ? pubRow.sug_rechev_nm || "" : "-"}`); }
  if (pubUse || ins.some(t => /במאגר הרכב הציבורי/.test(t)))
    check(c, "status.public_use", pubUse === ins.some(t => /במאגר הרכב הציבורי|מונית/.test(t)), ins.join(" | ").slice(0, 120), pubUse ? `an insight that the car is in the public register (${pubType})` : "(none)", `${regs}; public sug_rechev_nm=${pubRow ? pubRow.sug_rechev_nm || "" : "-"} owner="${R.baalut || ""}"`);
  // version B: the number beside the findings' title counts the rows that need attention, and the row that folds the plain facts names what it folds
  if (FX) { const f = cardOf(P, "overview", /^מידע חשוב/), m = f && f.more;
    if (f && !LOOK) check(c, "insight.count_value", f.head === (f.flagged ? `${f.flagged} לתשומת לב` : ""), f.head || "(no number)", f.flagged ? `${f.flagged} rows` : "(no number)", ins.join(" | ").slice(0, 120));
    // the new look says it in the card's title: how many recalls are open (one row, whatever their number) and how many more rows ask to be looked into.
    // With none it is calm, or, where another part of the page asks for something the rows do not count (a personal import, a tag), only a title
    if (f && LOOK) { const r = recUnknown ? 0 : openIds.length, rest = Math.max(0, f.flagged - (r ? 1 : 0)), more = k => k === 1 ? "דבר אחד לברר" : `${k} דברים לברר`, lost = P.head.lost.filter(k => k !== "recall"), TITLE = "מה עלה בבדיקה", CALM = /^לא עלה דבר לברר/;
      const tagKnown = X.sets.tag !== undefined && !X.errs.tag && !P.head.lost.includes("tag"), tagged = tagKnown ? (X.sets.tag || []).length > 0 : /תג חניה לנכה/.test(f.text);   // where our own read of that register failed, the row on the page explains the title
      const calm = (lost.some(k => k !== "catalog") ? ["שענו"] : lost.length ? ["שענו", "שנבדקו"] : ["שנבדקו"]).map(x => "לא עלה דבר לברר במאגרים " + x);
      const ex = cancelled ? [TITLE] : r ? [(r === 1 ? "ריקול אחד פתוח" : `${r} ריקולים פתוחים`) + (rest ? `, ועוד ${more(rest)}` : "")] : rest ? [more(rest)] : [...calm, ...(imp ? [TITLE] : [])];
      check(c, "insight.count_value", ex.includes(f.say) || tagged && !cancelled && !r && !rest && f.say === TITLE, f.say || "(no title)", ex.join(" / "), `${f.flagged} rows: ${ins.join(" | ").slice(0, 120)}`);
      // "nothing to look into" is a claim about everything the page knows, on the page, on the picture a check is shared as and on the PDF's cover: never beside
      // something the registers show against the car, and never with data that did not load on the last two, whose reader cannot look further
      const L0 = cancelled || X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td), one = k => String(R[k] ?? "").trim() === "1", fixT = (P.tabs.buy || {cards: []}).cards.flatMap(x => x.xfer || []).flatMap(b => b.rows).filter(x => (x.k === "bad" || x.k === "warn") && !/תג חניה/.test(x.t));
      const why = [cancelled && "off the road", inactive && "registered as inactive", !X.primary && "in no main register", hold && hold.status, L0 && (L0.k !== "ok" || L0.days <= 60) && "the test is over, near or not clear", openIds.length > 0 && "an open recall", pubUse && `public register (${pubType})`,
        kindOf(R.baalut) === "rental" && "rental owner now", recUnknown && "recall data did not load", structR && "a change of structure", one("gapam_ind") && "LPG fitted", fixT.length > 0 && `the transfer check: ${fixT[0].t.slice(0, 50)}`].filter(Boolean);
      check(c, "insight.calm_say", !(CALM.test(f.say) && why.length), f.say, why.length ? `something to look into: ${why.join(", ")}` : "(either)", regs);
      const whyP = [...why, lost.length > 0 && `did not load: ${lost.join(", ")}`, P.head.toTab.some(x => /פשרה/.test(x.t)) && "a settlement the picture leaves out"].filter(Boolean);
      const pics = P.head.pics, picCalm = pics.some(t => CALM.test(t));
      if (pics.length) check(c, "share.calm_say", !(picCalm && whyP.length), pics.join(" / "), whyP.length ? `not calm: ${whyP.join(", ")}` : "(either)", regs);
      // the tag blocks a transfer on the internet until it is taken off, so beside it the calm sentence is not true; personal, so counted only
      if (tagKnown && !cancelled) { check(c, "insight.calm_tag", !(tagged && CALM.test(f.say)), "", "", "", true); if (pics.length) check(c, "share.calm_tag", !(tagged && picCalm), "", "", "", true); }
      // the word at the end of each finding fits what the finding is, and its colour fits the word
      const wordOf = x => x.line ? {warn: "y ייתכן", unlisted: "y לברר", cached: "n לא עדכני", partial: "n חלקי", thin: "n חלקי", ok: "g נבדק"}[x.line] : x.k === "bad" && /^ריקול|^\d+ ריקולים/.test(x.t) ? (/^\d/.test(x.t) ? "r פתוחים" : "r פתוח") : cancelled ? "n לידיעה"
        : x.k === "bad" ? (/^(?:הטסט|הרישיון) לא בתוקף$/.test(x.t) ? "r פג" : "r לברר") : x.k === "warn" ? (/לדגם$|פשרה|לפי פסקי? דין$/.test(x.t) ? "y ייתכן" : /^(?:הטסט|הטסט הראשון|חידוש הרישיון) מתקרב$/.test(x.t) ? "y בקרוב" : "y לברר") : x.k === "ok" ? (/ק״מ/.test(x.t) ? "g סביר" : "g נבדק") : "n לידיעה";
      const offW = f.tells.filter(x => !x.fold && !x.open && `${x.c} ${x.w}` !== wordOf(x));
      check(c, "insight.state_word", !offW.length, offW.map(x => `${x.t.slice(0, 40)}: ${x.w || "(no word)"} [${x.c}]`).join("; "), offW.map(wordOf).join("; "), ""); }
    if (m) check(c, "insight.more_value", m.t === (m.in.length === 1 ? "עוד פרט אחד" : `עוד ${m.in.length} פרטים`) && [" · ", ", "].some(x => m.s === m.in.join(x)), `${m.t}: ${m.s}`.slice(0, 160), m.in.join(" · ").slice(0, 160), ""); }
  // F2: "no red flags" is a claim about everything the page knows: never with a rental owner now, a public-register car or recall data that did not load
  { const buyT = (P.tabs.buy || {}).text || "", none = /לא עלו דגלים אדומים|לא עלה דבר לברר/.test(buyT);
    const why = [kindOf(R.baalut) === "rental" && "rental owner now", pubUse && `public register (${pubType})`, recUnknown && "recall data did not load"].filter(Boolean);
    if (!cancelled && buyT && (none || !FX)) check(c, "buyer.no_red_flags", !(none && why.length), none ? "לא עלו דגלים אדומים בנתונים" : "(flags listed)", why.length ? `a flag for: ${why.join(", ")}` : "(either)", `owner="${R.baalut || ""}"`);
    // a disabled parking tag is personal: counted quietly, never printed
    if (!cancelled && buyT && (none || !FX) && X.sets.tag !== undefined && !X.errs.tag && !P.head.lost.includes("tag")) check(c, "buyer.no_red_flags_tag", !(none && (X.sets.tag || []).length > 0), "", "", "", true); }
  if (EYE && !cancelled && !recUnknown && (LOOK ? !!FC.say : /לא עלו דגלים אדומים/.test((P.tabs.buy || {}).text || "")) && !P.head.ownMirror && ![X.errs.owners, X.errs.tech].some(Boolean)) {
    const t = sp((P.tabs.buy || {}).text), calm = !LOOK || FC.say === "לא עלה דבר לברר במאגרים שנבדקו";   // the new look: a line of its own under the calm title, and under no other
    const sh = LOOK ? (FC.notes || []).map(n => n.match(/^(.+?) לא (מופיע(?:ים)?) במאגר ל(רכב|גרור) הזה\.$/)).find(Boolean) || [""] : (t.match(/לא עלו דגלים אדומים בנתונים(?:, אבל (.+?) לא (מופיע(?:ים)?) במאגר ל(רכב|גרור) הזה)?\. זה לא מחליף בדיקה במכון\./) || ["?"]), km = kmMine(R), m = ym(R.moed_aliya_lakvish), tr = isTrailerR(R), L = X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td);
    const young = !!m && (today.getFullYear() - m.getFullYear()) * 12 + today.getMonth() - m.getMonth() + (today.getDate() - m.getDate()) / 30 < 3, before1 = !!feeMine(R, pubUse, L);
    const ex = !calm ? [] : [X.noTest && "תאריכי טסט", !young && !tr && !before1 && !km.km && !km.odd && "ק״מ", !young && !(X.sets.owners || []).some(r => !E(r.baalut)) && "בעלים קודמים"].filter(Boolean), got = sh[0] === "?" ? "?" : (sh[1] || "").replace(/ ו(?=\S+(?: \S+)?$)/, ", ");
    check(c, "buyer.lacks", got === ex.join(", ") && (!ex.length || sh[2] === (ex.join() === "ק״מ" ? "מופיע" : "מופיעים") && sh[3] === (tr ? "גרור" : "רכב")), got || "(nothing missing)", ex.join(", ") || "(nothing missing)", `km=${R.kilometer_test_aharon ?? ""} owners=${(X.sets.owners || []).length} ${regs}`); }
  // "אפשר להעביר בעלות?" (deep audit 12/2026): what the registers show that stops a transfer is a row to settle (bad or warn: an inactive car, a live
  // public registration), a model recall the per-car list cannot answer is a question (unk), and the summary counts the rows to settle. Every block
  // is read: the buyer card's summary and the fourth stage's full list
  { const xs = cancelled ? [] : (P.tabs.buy || {cards: []}).cards.flatMap(x => x.xfer || []), rowsT = xs.map(b => b.rows.map(r => `${r.k}:${r.t.slice(0, 40)}`).join(" / ")).join(" || ").slice(0, 160);
    if (xs.length) {
      const cnt = b => { const m = b.sum.match(/^יש (דבר אחד|(\d+) דברים) להסדיר/); return m ? (m[2] ? N(m[2]) : 1) : 0; }, fix = b => b.rows.filter(r => r.k === "bad" || r.k === "warn").length;
      check(c, "status.transfer_count", xs.every(b => cnt(b) === fix(b)), xs.map(b => `${cnt(b)} in the summary`).join(", "), xs.map(b => `${fix(b)} rows to settle`).join(", "), rowsT);
      check(c, "buyer.sum_said", xs.every(b => fix(b) ? cnt(b) > 0 : /הבדיקה חלקית\.|לא מצאנו (?:בהם )?חסם/.test(b.sum)), xs.map(b => b.sum.slice(0, 60) || "(empty)").join(" / "), xs.map(b => fix(b) ? "how many things to settle" : "nothing found, or a check in part").join(" / "), "");
      // no test date: "of its kind" only of a register that keeps none, and an inactive car is told of the test once
      if (EYE) { const tt = xs.flatMap(b => b.rows).map(r => r.t).filter(t => t.startsWith("תוקף הטסט לא מופיע במאגר")), kind = X.noTest && !noCodeR(X, R), w = `תוקף הטסט לא מופיע במאגר ל${kind ? "סוג הרכב" : "רכב"} הזה.${inactive ? "" : " בודקים ברישיון הרכב שהטסט בתוקף: בלי טסט בתוקף אין העברה באינטרנט."}`;
        if (tt.length) check(c, "buyer.transfer_test", tt.every(t => t === w), tt.find(t => t !== w) || tt[0], w, regs); }
      if (inactive) check(c, "status.transfer_inactive", xs.every(b => b.rows.some(r => r.k === "bad" && /לא פעיל/.test(r.t))), rowsT, "a row to settle: the car is registered as inactive", regs);
      if (pubUse) check(c, "status.public_now", xs.every(b => b.rows.some(r => r.k === "warn" && /רכב ציבורי/.test(r.t))), rowsT, `a row to settle: still registered as public (${pubType})`,
        `public bitul_cd=${pubRow.bitul_cd ?? ""} tokef_dt=${pubRow.tokef_dt || ""}; ${regs}`);
      // the vehicle's own public registration (a taxi or a bus) is not asked to have been "converted to private"; a private car's old one is
      if (pubUse) { const insT = (cardOf(P, "overview", /^מידע חשוב/) || {text: ""}).text;
        const pt = [...xs.flatMap(b => b.rows).filter(r => /רכב ציבורי/.test(r.t)).map(r => r.t), ...(/במאגר הרכב הציבורי/.test(insT) ? [insT.slice(insT.indexOf("במאגר הרכב הציבורי"))] : [])];
        check(c, "status.public_wording", pt.length > 0 && pt.every(t => /הוסב לפרטי/.test(t) !== pubMainR), pt.map(t => t.slice(0, 50)).join(" / ").slice(0, 160),
          pubMainR ? "the vehicle's own public registration: what the transfer needs, not 'converted to private'" : "still registered as public: check it was converted to private", regs); }
      // "did not answer" is said only of a register that did not (23.12.2026: every two-wheeler and heavy vehicle read «לא כל המאגרים ענו עכשיו», because
      // its register publishes no test date)
      const says = xs.flatMap(b => [b.sum, ...b.rows.map(r => r.t)]).find(t => /לא כל המאגרים ענו|לא ענ[הו] עכשיו|לא נטענה עכשיו/.test(t));
      check(c, "buyer.partial_said", !says || P.head.lost.length > 0 || recUnknown || P.head.recallEmpty, says ? says.slice(0, 90) : "(none)", "(none): the page has every register", rowsT);
      const maybe = xs.flatMap(b => b.rows).filter(r => /ייתכן ריקול|לא ידוע אם הרכב נכלל/.test(r.t));
      { const KNOWN = [["unk", /^מאגר הריקולים לא ענה עכשיו/], ["warn", /^עם ריקול פתוח משרד התחבורה יכול לחסום/], ["unk", /^ייתכן ריקול(?: חדש)? לדגם\. בודקים באתר היבואן/], ["unk", /^(?:ריקול|\d+ ריקולים) לדגם ולשנת הייצור, לא ידוע אם הרכב נכלל\. בודקים/], ["unk", /^רשימת הריקולים לדגם לא נטענה עכשיו/]],
        off = xs.flatMap(b => b.rows).filter(r => /ריקול/.test(r.t) && !KNOWN.some(([k, re]) => k === r.k && re.test(r.t)));
        if (!FX || LOOK) check(c, "recalls.transfer_words", !off.length, off.map(r => `${r.k}:${r.t.slice(0, 60)}`).join(" / ") || "(as they are)", "one of the five sentences on a recall", ""); }
      if (maybe.length) check(c, "recalls.transfer_possible", maybe.every(r => r.k === "unk"), maybe.map(r => `${r.k}:${r.t.slice(0, 50)}`).join(" / "), "a question to the importer (?), not a thing to settle", "");
      // version B: the closed row says how many, or that nothing was found, and "לא נמצא חסם" is a claim about everything the page knows, as "no red
      // flags" was: never with something the registers show against a transfer, nor when a register that bears on one did not load
      if (FX) { const row = cardOf(P, "buy", /^אפשר להעביר בעלות/), b = (row && row.xfer[0]) || {sum: "", rows: []}, n = fix(b), clear = !!row && row.val === "לא נמצא חסם";
        check(c, "status.transfer_value", !!row && row.val === (n === 1 ? "דבר אחד להסדיר" : n ? `${n} דברים להסדיר` : /הבדיקה חלקית/.test(b.sum) ? "בדיקה חלקית" : "לא נמצא חסם"), row ? row.val : "(no row)", `${n} rows to settle: ${b.sum.slice(0, 60)}`, rowsT);
        const L = X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td), lost = P.head.lost.filter(k => !/^(tech|owners|cont|dpf|model)$/.test(k)), why = [inactive && "registered as inactive", hold && hold.status, L && L.k !== "ok" && "the test is over or not clear", (X.sets.recall || []).length > 0 && "an open recall",
          pubUse && `public register (${pubType})`, recUnknown && "recall data did not load", lost.length > 0 && `did not load: ${lost.join(", ")}`].filter(Boolean);
        check(c, "buyer.no_block", !(clear && why.length), row ? row.val : "(no row)", why.length ? `not "nothing found": ${why.join(", ")}` : "(either)", regs);
        if (X.sets.tag !== undefined && !X.errs.tag && !P.head.lost.includes("tag")) check(c, "buyer.no_block_tag", !(clear && (X.sets.tag || []).length > 0), "", "", "", true); }
      else { const clear = xs.some(b => /לא מצאנו (?:בהם )?חסם/.test(b.sum)), L = X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td), why = [inactive && "registered as inactive", hold && hold.status, L && L.k !== "ok" && "the test is over or not clear", (X.sets.recall || []).length > 0 && "an open recall",
          pubUse && `public register (${pubType})`, recUnknown && "recall data did not load"].filter(Boolean);
        check(c, "buyer.no_block", !(clear && why.length), clear ? "לא מצאנו חסם" : "(something to settle, or a check in part)", why.length ? `not "nothing found": ${why.join(", ")}` : "(either)", regs);
        if (X.sets.tag !== undefined && !X.errs.tag && !P.head.lost.includes("tag")) check(c, "buyer.no_block_tag", !(clear && (X.sets.tag || []).length > 0), "", "", "", true); } } }
  // F7: the model's open-recall rate is not shown as a figure when this page could not read the recall data
  { const all = Object.values(P.tabs).map(t => (t && t.text) || "").join(" "), m = all.match(/(?:ריקולים פתוחים לכל 1,000 רכבים|רכבים עם ריקול פתוח, מכל 1,000)[:\s]*([\d.]+)/);
    if (recUnknown) check(c, "stats.recall_rate_unknown", !m, m ? `rate ${m[1]}` : "(no rate)", "(no rate while the recall data did not load)", "");
    // 24.12: the typical km is read at the yearly test, and a private car has its first one after three years: no such figure for a year most of whose cars
    // had none yet (47,000 km was shown as typical of the cars of 2025). The year whose middle is three years ago is the last one with a figure
    const lim = kmLim((P.raw || {}).ms), k = all.match(/ק״מ אופייני(?: לדגם,)? בטסט האחרון[:\s]*([\d,]+)|הק״מ האופייני בטסט הוא כ-([\d,]+)/);
    if (N(R.shnat_yitzur) > lim) check(c, "stats.typical_km", !k, k ? `typical km ${k[1] || k[2]}` : "(none)", "(none: most cars of this year had no yearly test yet)", `shnat_yitzur=${R.shnat_yitzur}, last year with a figure ${lim}`); }
  const noBuy = cancelled && !P.head.tabs.includes("buy");   // since 1.42.0 a car off the road has no buy tab at all (index.html renderResult)
  if (!noBuy) { const ck = cardOf(P, "buy", /^מה נבדק/), first = ck ? ck.items[0] || "" : "";
    const want = cancelled ? GONE : inactive ? "הרכב רשום כלא פעיל" : hold ? hold.status : X.primary ? "הרכב פעיל ולא בוטל" : "הרכב לא מופיע כרגע במאגר הרכבים הפעילים";
    check(c, "status.buy_checklist", first === want, first || "(no checks card)", want, regs);
    if (FX) { const ok = ck ? ck.marks.filter(m => m === "ok").length : 0, no = ck ? ck.marks.length - ok - ck.lv.filter(m => m === "info").length : 0, exV = [ok === 1 ? "תקינה אחת" : ok ? `${ok} תקינות` : "", no ? `${no} לתשומת לב` : ""].filter(Boolean).join(", ");
      check(c, "status.checks_value", !!exV && ck.val === exV, ck ? ck.val : "(no row)", exV || "(checks)", ck ? ck.items.join(" | ").slice(0, 160) : ""); } }
  // the buy plan follows what the vehicle is (index.html tabBuy, 28.10): an electric one is checked for its battery, charging port and range
  // instead of its engine and exhaust, a plug-in for both, a two-wheeler has no air conditioner; a car off the road gets no tab, or one line and no plan
  { const bc = cardOf(P, "buy", /^לפני שקונים$/), st = bc ? bc.steps : [], svc = (P.tabs.buy || {cards: []}).cards.some(x => /^מרווח/.test(x.title));
    if (cancelled) check(c, "status.cancelled_buy", noBuy || !!bc && !st.length && (exTaxi ? /^המספר הזה היה של מונית ובוטל/ : /^הרכב ירד מהכביש ואינו יכול לנסוע/).test(sp(bc.text)) && !svc,
      !bc ? "(no card)" : (st.length ? `${st.length} steps` : sp(bc.text).slice(0, 50)) + (svc ? " + the service card" : ""), "no buy tab, or one line that the car cannot be driven, no steps, no service card", regs);
    else {
      check(c, "status.buy_plan", st.length === 6, bc ? `${st.length} steps` : "(no card)", "6 steps", regs);
      const s3 = (st.find(s => s.t === "בפגישה עם הרכב") || {}).body || "", s4 = (st.find(s => s.t === "בדיקה במכון") || {}).body || "";
      const port = s3.includes("שקע הטעינה"), exh = s3.includes("אגזוז"), trl = /וו החיבור|שהחיבור ננעל/.test(s3);   // today's page says «שוו החיבור», the coming version «שהחיבור» (28.12.2026)
      // a trailer is checked at its coupling, lights, frame and wheels, and at the inspection for its frame, axle and coupling (deep audit 12/2026)
      const shown = trl ? `trailer${s3.includes("מזגן") || exh ? ", engine lines too" : ""}${s4.includes("בשלדה, בסרן") ? "" : ", step 4 ?"}`
        : `${!s3 ? "(no step 3)" : exh ? (port ? "plug-in" : "engine") : port && s3.includes("הטווח") ? "electric" : "?"}${s3.includes("מזגן") ? "" : ", no air conditioner"}${s4.includes("בסוללה, במנוע") ? ", battery at the inspection" : s4.includes("במנוע, בגיר") ? "" : ", step 4 ?"}`;
      // the app's fuelKind and driveType, on each row it can read as the car's model row
      const exps = isTrailerR(R) ? ["trailer"] : [...new Set(Ws.map(w => { const f = String(pickE(R.sug_delek_nm, w.delek_nm) || ""), ev = f.includes("חשמל") && !f.includes("בנזין") && !f.includes("דיזל");
        const tech = String(w.technologiat_hanaa_nm || R.technologiat_hanaa_nm || "").toUpperCase(), plug = !ev && !tech.includes("חשמלי") && (/PLUG|פלאג|נטען/.test(tech) || (!/היברידי/.test(tech) && /חשמל\//.test(String(R.sug_delek_nm || ""))));   // a regular hybrid's חשמל/בנזין is not a plug-in (22.11)
        return `${ev ? "electric" : plug ? "plug-in" : "engine"}${/^(two-wheeler|quad)$/.test(kindR(X, R)) ? ", no air conditioner" : ""}${ev ? ", battery at the inspection" : ""}`; }))];
      if (EYE && st.length) { const t = (P.tabs.buy || {}).text || "", a = /ורק אז (?:התחילו לנהוג ברכב|סעו)/.test(t) ? "drive" : /ורק אז (?:התחילו לגרור|גררו) אותו/.test(t) ? "tow" : "(neither)"; check(c, "identity.after_deal", a === (isTrailerR(R) ? "tow" : "drive"), a, isTrailerR(R) ? "tow" : "drive", regs); }
      if (st.length) check(c, "identity.buy_steps", exps.includes(shown), shown, exps.join(" or "), `fuel=${R.sug_delek_nm || ""} model fuel=${vals(Ws, "delek_nm").join("|")} tech=${vals(Ws, "technologiat_hanaa_nm").join("|") || R.technologiat_hanaa_nm || ""} ${regs}`);
      // where the last four of the chassis number are found, and how long tyres last: a scooter has no windscreen and a trailer no door pillar
      if (KINDS && st.length) { const kd = kindR(X, R), at = t => /ראש ההיגוי/.test(t) ? "steering head" : /לוחית היצרן/.test(t) ? "frame" : /השמשה/.test(t) ? "windscreen" : "", b = LOOK ? sp(P.tabs.buy.text) : (P.tabs.buy || {cards: []}).cards.map(x => x.text).join(" "), v4 = (b.match(LOOK ? /4 התווים האחרונים של מספר השלדה.*?(?=מתאים|$)/ : /4 התווים האחרונים של מספר השלדה[^✓]*/) || [""])[0], ty = b.includes("הם מחזיקים כ-40 עד 50 אלף");
        if (v4) check(c, "identity.vin_place", at(v4) === (miniR(R) ? "frame" : kd === "two-wheeler" ? "steering head" : kd === "car" ? "windscreen" : "frame"), at(v4) || v4.slice(0, 60), miniR(R) ? "a small four-wheeled car" : kd, regs);
        check(c, "identity.tyre_life", ty === (kd === "car"), ty ? "40 to 50 thousand km" : "(not said)", kd === "car" ? "40 to 50 thousand km" : `(not said: ${kd})`, regs); } }
    const age = ins.filter(t => /^רכב בן \d+$/.test(t));
    if (cancelled) check(c, "insight.age_cancelled", !age.length, age.join(" | ") || "(none)", "(none: the car is off the road)", ""); }
  // a trailer is named a trailer, and "over 3.5 tonnes" is said only of a vehicle that is (deep audit 12/2026: 750 kg trailers read as heavy vehicles)
  if (X.primary === "heavy") { const tr = isTrailerR(R), want = tr ? "גרור: מידע חלקי" : noCodeR(X, R) ? "רכב בלי קוד דגם: מידע חלקי" : "רכב כבד: מידע חלקי", it = cardOf(P, "overview", /^מידע חשוב/), over = /מעל 3\.5 טון/.test(it ? it.text : "");
    if (EYE3) { const t = it ? sp(it.text) : "", w = tr ? "אין תאריך טסט אחרון והיסטוריית בעלויות." : noCodeR(X, R) ? "היסטוריית בעלויות ונתוני בטיחות ואבזור." : "ונתוני דגם כמו מערכות בטיחות וריקולים."; check(c, "status.heavy_says", t.includes(w), t.slice(0, 200), w, regs); }
    check(c, "status.heavy_note", ins.includes(want), ins.join(" | ").slice(0, 120), want, tr ? `kvutzat_sug_rechev=${R.kvutzat_sug_rechev || ""} tkina_EU=${R.tkina_EU || ""}` : "");
    if (posV(R.mishkal_kolel) && N(R.mishkal_kolel) <= 3500) check(c, "status.heavy_weight", !over, over ? "מעל 3.5 טון" : "(not said)", "(no 'over 3.5 tonnes')", `mishkal_kolel=${R.mishkal_kolel}`);
    else if (noCodeR(X, R)) check(c, "status.heavy_weight", !over, over ? "מעל 3.5 טון" : "(not said)", "(no 'over 3.5 tonnes')", `no weight, EU class ${R.tkina_EU || R.sug_rechev_EU_cd || ""}`); }
  // the inactive registers hold cars whose licence ended more than 13 months ago, and the page says so (24.12.2026: the shortest of 571 was 407 days)
  check(c, "status.inactive_insight", (inactive && !cancelled) === ins.includes("הרכב לא פעיל"), ins.join(" | ").slice(0, 120), inactive && !cancelled ? "הרכב לא פעיל" : "(none)", regs);
  if (SAID && inactive && !cancelled) { const t = ((cardOf(P, "overview", /^מידע חשוב/) || {}).text || "").includes(EYE2 && toD(R.tokef_dt) ? `הרישיון של הרכב נגמר ב-${fd(R.tokef_dt)} ולא חודש מאז` : "לא חודש יותר מ-13 חודשים"), end = toD(R.tokef_dt), days = end ? Math.round((td - end) / 864e5) : null, what = EYE2 && end ? "the day it ended said" : "13 months said";
    check(c, "status.inactive_text", t && (days === null || days > 395), t ? what : "(not said)", days === null ? what : `${what}: the licence ended ${days} days ago, more than 13 months`, `tokef_dt=${R.tokef_dt || ""}`); }
  if (cancelled) { const sh = factOf(P, "overview", /^רישוי וטסט$/, GONE_W), ex = E(R.bitul_dt) ? "" : fd(R.bitul_dt);
    check(c, "status.cancel_date", sp(sh) === sp(ex), sh, ex, "");
    const why = factOf(P, "overview", /^רישוי וטסט$/, "סיבה"); const code = String(((X.sets.public || [])[0] || {}).bitul_cd ?? ""), says = WHYS && R.bitul_nm && WHY_R[code] || sp(R.bitul_nm || "");   // by the register's code, not by its shorthand
    check(c, "status.cancel_reason", sp(why) === says, why, says || "(none)", regs + ` code ${code}`); }
  // test: the dates as the register writes them (none from a register that publishes none), the licence state from them
  { const top = X.primary && X.sets[X.primary][0];
    if (X.noTest && top && (toD(top.tokef_dt) || toD(top.mivchan_acharon_dt))) check(c, "test.no_dates_register", false, "(dates hidden)", `the ${X.primary} register has dates for this car`, `tokef_dt=${top.tokef_dt || ""} mivchan=${top.mivchan_acharon_dt || ""}`);
    // the licence date's label reads "הטסט פג" once the date has passed (index.html licKey, 28.10), and speaks of the licence alone before the first test
    const LK = licMine(R.tokef_dt, R.mivchan_acharon_dt, td), LF = feeMine(R, pubUse, LK), nm = LF ? "הרישיון" : "הטסט", lkey = LK && LK.days < 0 ? `${nm} פג` : LF ? "הרישיון בתוקף עד" : "טסט בתוקף עד";
    const lc = cardOf(P, "overview", /^רישוי וטסט$/) || {notes: []}, sh = factOf(P, "overview", /^רישוי וטסט$/, lkey), sl = factOf(P, "overview", /^רישוי וטסט$/, "טסט אחרון");
    const expV = X.noTest || !toD(R.tokef_dt) ? "" : fd(R.tokef_dt), expL = X.noTest || !testMine(R) ? "" : fd(R.mivchan_acharon_dt);
    check(c, "test.valid_until", sh === expV, sh, expV || "(not shown)", `tokef_dt=${R.tokef_dt || ""}${X.datesFrom ? " (from " + X.datesFrom + ")" : ""}; the row's name should read "${lkey}"${LF ? ` (${LF.fee ? "renewed by the fee" : "no test so far"}, first test ${LF.next || "in an unknown month"})` : ""}`);
    check(c, "test.last", sl === expL, sl, expL || "(not shown)", `mivchan_acharon_dt=${R.mivchan_acharon_dt || ""} first-reg=${R.rishum_rishon_dt || ""} road=${R.moed_aliya_lakvish || ""}`);
    const noDates = lc.notes.some(t => /לא מפרסם במאגרים הפתוחים תאריכי טסט/.test(t));
    check(c, "test.no_dates_note", noDates === X.noTest, noDates ? "note shown" : "(none)", X.noTest ? "note: the register publishes no test dates" : "(none)", regs);
    // and it names the vehicle: a small four-wheeled car is no two-wheeler
    if (noDates && X.noTest && X.primary === "moto") { const t = lc.notes.find(x => /תאריכי טסט/.test(x)) || "", who = /לרכב דו-גלגלי/.test(t) ? "a two-wheeler" : /לרכב זעיר/.test(t) ? "a small car" : "?", ex = miniR(R) ? "a small car" : "a two-wheeler"; check(c, "test.no_dates_who", who === ex, who, ex, regs); }
    const L = cancelled || X.noTest ? null : licMine(R.tokef_dt, R.mivchan_acharon_dt, td);
    const noTokef = lc.notes.some(t => /לא מראה תאריך תוקף לטסט/.test(t));
    check(c, "test.no_tokef_note", noTokef === (!cancelled && !X.noTest && !L), noTokef ? "note shown" : "(none)", !cancelled && !X.noTest && !L ? "note: no licence date" : "(none)", `tokef_dt=${R.tokef_dt || ""}`);
    const my = d => `${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`, tf = P.head.facts4.find(f => /(?:טסט|רישיון) עד|(?:הטסט|הרישיון) פג/.test(f.k));
    // version B: a fact with its month, red once it is over and amber when it is near or not clear
    const pill = FX ? (tf ? `${tf.k} ${tf.v}${tf.cls ? ` [${tf.cls}]` : ""}` : "") : P.head.pills.find(p => /^טסט|^רישיון (?:עד|לא)|^לא ברור אם (?:הטסט|הרישיון) חודש$/.test(p)) || "", nm0 = LF ? "רישיון" : "טסט";
    const expPill = !L ? "" : FX ? `${L.k === "bad" ? `${LOOK ? nm : "הטסט"} פג` : `${LOOK ? nm0 : "טסט"} עד`} ${my(L.ex)}${L.k === "bad" ? " [bad]" : L.k !== "ok" || L.days <= 60 ? " [warn]" : ""}`
      : L.k === "ok" ? `${nm0} עד ${my(L.ex)}` : L.k === "bad" ? `${nm0} לא בתוקף` : `לא ברור אם ${nm} חודש`;
    if (FX) { const m = x => fd(x).replace(/^\d{1,2}\/(?=\d{1,2}\/)/, ""), road = pickE(R.moed_aliya_lakvish, R.rishum_rishon_dt), v = (cardOf(P, "overview", /^רישוי וטסט$/) || {val: ""}).val;
      const exV = expL ? `טסט אחרון ${m(R.mivchan_acharon_dt)}` : cancelled && !E(R.bitul_dt) ? `${GONE_W} ${m(R.bitul_dt)}` : !E(road) ? `עלה לכביש ${m(road)}` : "";
      check(c, "test.row_value", sp(v) === exV, v || "(nothing)", exV || "(nothing)", `mivchan_acharon_dt=${R.mivchan_acharon_dt || ""} bitul_dt=${R.bitul_dt || ""} road=${road || ""}`);
      // the new look: how much is left of the licence, as a bar between the last test and its end, only while both are known and a day is left
      if (LOOK) { const g = (P.tabs.overview.rows.find(r => r.t === "רישוי וטסט") || {}).fig, a = testMine(R) || (LF && L ? new Date(L.ex.getFullYear() - 1, L.ex.getMonth(), L.ex.getDate()) : null), all = L && a ? (L.ex - a) / 864e5 : 0, on = !!L && L.k === "ok" && L.days >= 1 && all > 0;
        const exT = on ? [L.days > 60 ? `נשארו כ-${Math.round(L.days / 30.4)} חודשים` : L.days === 1 ? "נשאר יום אחד" : `נשארו ${L.days} ימים`, `בתוקף עד ${m(R.tokef_dt)}`] : [], exW = on ? Math.max(1.5, Math.min(100, L.days / all * 100)) : 0;
        check(c, "test.fig", on ? !!g && g.t.join(" | ").replace("נשארו יום אחד", "נשאר יום אחד") === exT.join(" | ") && Math.abs(g.w[0] - exW) < 0.5 : !g, g ? `${g.t.join(" | ")} [${g.w.join(" ")}]` : "(no bar)", on ? `${exT.join(" | ")} [${exW.toFixed(1)}]` : "(no bar)", `state=${L ? L.k + " " + L.days + "d" : "-"}`); } }
    check(c, "test.pill", pill === expPill, pill || "(none)", expPill || "(none)", `tokef_dt=${R.tokef_dt || ""} mivchan=${R.mivchan_acharon_dt || ""} state=${L ? L.k + " " + L.days + "d" : "-"}`);
    const tIns = ins.filter(t => /^(?:הטסט|הרישיון) לא בתוקף$|^לא ברור אם (?:הטסט|הרישיון) חודש$|^(?:הטסט|הטסט הראשון|חידוש הרישיון) מתקרב$/.test(t)).join(" | ");
    const expIns = !L ? "" : L.k === "bad" ? `${nm} לא בתוקף` : L.k !== "ok" ? `לא ברור אם ${nm} חודש` : L.days <= 60 ? `${!LF ? "הטסט" : LF.fee || !LF.known ? "חידוש הרישיון" : "הטסט הראשון"} מתקרב` : "";
    check(c, "test.insight", tIns === expIns, tIns || "(none)", expIns || "(none)", `state=${L ? L.k + " " + L.days + "d" : "-"}`);
    if (FIRST) {
      const ev = `road=${R.moed_aliya_lakvish || ""} first-reg=${R.rishum_rishon_dt || ""} origin=${R.mkoriut_nm || ""} type=${R.sug_degem || ""} licence=${R.tokef_dt || ""} public=${pubUse}`, F = L && LF;
      const fst = factOf(P, "overview", /^רישוי וטסט$/, "הטסט הראשון"), want = F && F.next ? `לקראת ${F.next}` : "";
      check(c, "test.first", sp(fst) === want, fst || "(not shown)", want || "(not shown)", ev);
      // every tab speaks of one and the same thing: no "test" that ends on a licence renewed by the fee alone, and no "without a test" on one that needs it
      // (the terms of a deal are the importer's notice, which may tell of a licence that ran out while the car waited for its part: not our word on this car's test; Opel, 28.12.2026)
      const deals = (((P.raw || {}).stl || {}).all || []).flatMap(x => [x.b, x.cond]).filter(Boolean), all = deals.reduce((a, x) => a.split(x).join(""), [P.head.pills.join("\n"), ...Object.values(P.tabs).map(t => (t && t.text) || "")].join("\n").replace(/הודעה כשהטסט מתקרב/g, "")), bad = L && all.match(F && (F.fee || F.known) ? /טסט בתוקף עד|הטסט (?:פג|לא בתוקף|מתקרב|חודש)|(?:בלי|עם) טסט ש?(?:אינו )?בתוקף|מסדירים טסט|טסט קרוב|הטסט הבא:/ : F ? /טסט בתוקף עד|הטסט (?:פג|לא בתוקף|מתקרב|חודש)|(?:בלי|עם) טסט ש?(?:אינו )?בתוקף|מסדירים טסט/ : /הרישיון (?:בתוקף עד|פג|מתחדש)|חידוש הרישיון מתקרב|\(אגרה, בלי טסט\)|בתשלום האגרה, בלי טסט/);
      check(c, "test.one_word", !bad, bad ? all.slice(Math.max(0, bad.index - 40), bad.index + 60).replace(/\s+/g, " ") : "(one word on the page)", F ? "the licence of a car that had no test" : "the test", ev);
      // and how it is renewed: "without a test" only while the fee is enough, "the first test" only on the licence that needs it
      if (NONE) { const no = /(?:משלמים את|מחדשים בתשלום) האגרה, בלי טסט|\(אגרה, בלי טסט\)|מתחדש בתשלום האגרה/, one = /נדרשים הטסט הראשון ותשלום האגרה|הטסט הראשון, ותשלום האגרה|תשלום האגרה, ואז הטסט הראשון|\(עם הטסט הראשון\)|הטסט הראשון מתקרב|הטסט הראשון(?:, לקראת [\d/]+)?: חשבו/, s = no.test(all) ? "without a test" : one.test(all) ? "with the first test" : "(not said)", ex = !F ? "(not said)" : F.fee ? "without a test" : F.known ? "with the first test" : "(not said)";
        check(c, "test.renewed_by", (s === ex || s === "(not said)" && !(F && (F.next || L.days < 0))) && !(no.test(all) && one.test(all)), s, ex, ev); }
      const why = F && L.k === "ok" && L.days <= 60 && F.known ? (F.fleet ? "ברכב ליסינג או השכרה הטסט הראשון הוא אחרי שנתיים" : "ברכב פרטי הטסט הראשון הוא אחרי שלוש שנים") : "", says = (all.match(/ברכב (?:פרטי|ליסינג או השכרה) הטסט הראשון הוא אחרי [א-ת ]+/) || [""])[0].trim();
      check(c, "test.first_why", says === why, says || "(none)", why || "(none)", ev); } }
  // km
  // version B: the km is one of the four facts, and the yearly pace is said in the km finding, which a car off the road does not get
  { const st = P.tabs.overview.stats, K = kmMine(R), pace = ((cardOf(P, "overview", /^מידע חשוב/) || {finds: []}).finds.map(f => f.p.match(/כ-([\d,]+) ק״מ בשנה(?:, לעומת| \(לפי הטסט)/)).find(Boolean) || [])[1];
    const km = FX ? fact4("ק״מ בטסט") && {v: fact4("ק״מ בטסט")} : st.find(s => s.k === "ק״מ בטסט האחרון"), per = FX ? pace && {v: pace} : st.find(s => s.k === "ממוצע לשנה");
    if (FX && cancelled) K.per = 0;
    const ev = `km=${R.kilometer_test_aharon || ""} test=${R.mivchan_acharon_dt || ""} road=${R.moed_aliya_lakvish || ""} first-reg=${R.rishum_rishon_dt || ""}${K.years ? " years=" + K.years.toFixed(2) : ""}`;
    check(c, "km.last_test", K.km ? !!km && N(dig(km.v)) === K.km : !km, km ? km.v : "(no tile)", K.km || "(no tile)", ev);
    { const said = ins.filter(t => t === "הק״מ שנרשם בטסט לא סביר").length, about = ins.filter(t => /^ק״מ (?:גבוה|נמוך|סביר)/.test(t)).length, txt = (cardOf(P, "overview", /^מידע חשוב/) || {}).text || "";
      check(c, "km.odd", K.odd ? said === 1 && about === 0 && txt.includes(`${K.odd.toLocaleString("en-US")} ק״מ, כנראה טעות הקלדה`) : said === 0, said ? "said to be a slip" : about ? "judged high, low or usual" : "(nothing said)", K.odd ? `${K.odd} said to be a slip` : "(no such line)", ev); }
    check(c, "km.per_year", K.per ? !!per && N(dig(per.v)) === K.per : !per, per ? per.v : "(no tile)", K.per || "(no tile)", ev);
    // a dashboard does not go down: up to 500 km under the test's reading is asked about as typing, further under it is said to be lower, and none of them reads as fine
    // («הרכב נסע הרבה פחות… זה אפשרי», 28.12.2026)
    if (KM_IN && K.km) { const L = P.head.kmIn || [], off = L.filter(([d, res, k, t]) => !(d > 500 ? res === "below_test" && k === "bad" : res === "typo" && k === "warn" && t.includes("מד ק״מ לא יורד")) || /מתאים|אפשרי/.test(t) || ![K.km, K.km - d].every(x => t.includes(x.toLocaleString("en-US"))));
      check(c, "km.typed_under", L.length > 0 && !off.length, off.length ? off.map(([d, res, , t]) => `${d} under: ${res}, ${t.slice(0, 60)}`).join(" | ") : L.length ? "asked" : "(no answer)", "up to 500 under: asked about as typing, more: lower than the test", ev); } }
  // 24.12.2026: findings that could vanish, or say another figure, with nothing to notice it (audit-blind.mjs changes what stands on the open page, one thing at a time,
  // and lists what no check here sees): what the technical register flags, the age, the pace of km, a car in no main register, days left to the test
  { const has = t => ins.includes(t), MF = [["shinui_mivne_ind", "בוצע שינוי מבנה"], ["gapam_ind", "הותקנה מערכת גפ״מ"], ["shnui_zeva_ind", "הצבע שונה"], ...(ONECH ? [["shinui_zmig_ind", "מידת הצמיגים שונתה"]] : [])], say = f => MF.filter(f).map(([, t]) => t).join(", ") || "(none)", tells = k => k === "shinui_mivne_ind" ? structR && !(EYE2 && flag("gapam_ind")) : flag(k);   // with LPG fitted the change of structure is the fitting itself: one finding
    check(c, "insight.changes", MF.every(([k, t]) => tells(k) === has(t)), say(([, t]) => has(t)), say(([k]) => tells(k)), MF.map(([k]) => `${k}=${R[k] ?? ""}`).join(" "));
    const age = now.getFullYear() - y, exA = age >= 15 && !cancelled ? `רכב בן ${age}` : "", shA = ins.filter(t => /^רכב בן /.test(t)).join(" | ");
    check(c, "insight.age", shA === exA, shA || "(none)", exA || "(none)", `year=${R.shnat_yitzur || ""}`);
    { const nr = "הרכב לא מופיע כרגע במאגר הרכבים", sh = has(nr) ? (tell(nr).match(/נרשם לראשונה ב-([\d/]+)/) || ["", "(no date)"])[1] : "(none)", ex = X.primary ? "(none)" : toD(R.rishum_rishon_dt) ? fd(R.rishum_rishon_dt) : "(no date)";
      check(c, "status.no_register", sh === ex, has(nr) ? `${nr}, ${sh}` : sh, X.primary ? ex : `${nr}, ${ex}`, regs); }
    // what is usual goes by the age (KMT): 20,000 km a year up to 3 years and 13,500 for each year after, and by how much more or less this model is driven. High for its age and usual
    // for its model is said as that, up to 1.6 times the km of its age
    const kmK = kmMine(R), per = cancelled ? 0 : kmK.per || 0, aK = kmK.years, usual = aK > 3 ? 19500 + 13500 * aK : 20000 * aK, q = KMT ? kmK.km / usual : per / 15000, fK = KMT && per && P.tabs.overview.ms ? kmOfModel((P.raw || {}).ms, y) : 0, qm = fK ? q / fK : q;
    const plain = KMT && q >= 1.25 && q < 1.6 && qm < 1.25, exK = !per ? "" : plain ? "ק״מ סביר לדגם הזה" : `ק״מ ${q <= 0.5 ? "נמוך" : q < 1.25 ? "סביר" : Math.min(q, qm) >= 1.6 ? "גבוה מאוד" : "גבוה"} ביחס לשנת הייצור`, shK = ins.filter(t => /^ק״מ .*ביחס לשנת הייצור$|^ק״מ סביר לדגם/.test(t)).join(" | ");
    const at = `(לפי הטסט האחרון${E(R.mivchan_acharon_dt) ? "" : ", " + fd(R.mivchan_acharon_dt)})`, h1 = x => fmt(Math.round(x / 100) * 100);
    const ageK = `כ-${h1(usual / aK)}`, modK = fK ? `כ-${h1(usual * fK / aK)}` : "";
    const exT = !per ? "" : KMT ? `כ-${fmt(per)} ק״מ בשנה, לעומת ${plain ? `${modK} בממוצע בדגם הזה. ברכב פרטי בגיל הזה הממוצע הוא ${ageK}` : `${ageK} בממוצע ברכב פרטי בגיל הזה${modK ? `. בדגם הזה הממוצע הוא ${modK}` : ""}`}. ${at.slice(1, -1)}.` : `כ-${fmt(per)} ק״מ בשנה, לעומת ממוצע של כ-15,000 ק״מ לרכב פרטי ${at}.`;
    if (EYE2 && !cancelled && /^ק״מ (?:גבוה|נמוך)/.test(shK)) check(c, "insight.km_todo", tell(shK).includes("בדקו שהק״מ במד המרחק תואם לטסטים ולחשבוניות הטיפול."), tell(shK).slice(-90), "the advice to hold the odometer against the tests and the invoices", "");
    if (FX || !cancelled) check(c, "insight.km", shK === exK && tell(shK).includes(exT), shK ? `${shK}: ${tell(shK).slice(0, 100)}` : "(none)", exK ? `${exK}: ${exT}` : "(none)", "");
    if (LIC && LIC.k === "ok" && LIC.days <= 60) { const ex = daysLeft(LIC.days), sh = (tell((f => !f ? "הטסט מתקרב" : f.fee || !f.known ? "חידוש הרישיון מתקרב" : "הטסט הראשון מתקרב")(feeMine(R, pubUse, LIC))).match(/בתוקף עד [\d/]+, ([^.]*)\./) || [])[1] || "";
      check(c, "test.days_left", sh === ex, sh || "(not said)", ex, `tokef_dt=${R.tokef_dt || ""}`); }
    // each finding is one a line above knows, and stands as what it is: to look into, fine, or a fact folded with the others
    const kindF = t => hold && t === hold.status ? "warn" : (FIND_K.find(([, re]) => re.test(t)) || [""])[0], TAG = /תג חניה לנכה/, lost = ins.filter(t => !TAG.test(t) && !kindF(t));
    check(c, "insight.known", !lost.length, lost.join(" | ").slice(0, 140) || "(none)", "(no finding without a check)", "");
    if (LOOK) { const off = FC.tells.filter(x => !x.line && !x.open && !x.fold && !TAG.test(x.t) && !/ריקול|פשרה/.test(x.t) && kindF(x.t) && kindF(x.t) !== x.k);
      check(c, "insight.level", !off.length, off.map(x => `${x.t}: ${x.k}`).join("; ") || "(as they are)", off.map(x => kindF(x.t)).join("; "), ""); }
    else if (!FX && FC.lv) { const off = FC.items.map((t, i) => ({t, k: FC.lv[i]})).filter(x => !TAG.test(x.t) && !/ריקול|פשרה/.test(x.t) && kindF(x.t) && kindF(x.t) !== x.k);
      check(c, "insight.level", !off.length, off.map(x => `${x.t}: ${x.k}`).join("; ") || "(as they are)", off.map(x => kindF(x.t)).join("; "), ""); } }
  // road dates. Two dates of one month are one date said twice: since 1.42.0 the page writes only the more precise of the two (index.html oneDate),
  // so the other row may be left out, and only while the row that stays is right
  { const a = R.moed_aliya_lakvish, b = R.rishum_rishon_dt, sh = factOf(P, "overview", /^רישוי וטסט$/, "עלה לכביש"), RL = ["רישום ראשון", "רישום ראשון בישראל"], [rl, xl] = EYE2 && usedR(R) ? RL.slice().reverse() : RL, rr = factOf(P, "overview", /^רישוי וטסט$/, rl), rx = factOf(P, "overview", /^רישוי וטסט$/, xl);   // a used import had a first registration abroad: the page says whose this one is
    const full = x => /^\d{4}-?\d{2}-?\d{2}/.test(String(x)), one = !E(a) && !E(b) && !!ym(a) && +ym(a) === +ym(b), left = one ? (full(b) && !full(a) ? "a" : "b") : "";
    check(c, "road.first_date", E(a) ? E(sh) : sh === fd(a) || left === "a" && E(sh) && rr === fd(b), sh, E(a) ? "" : fd(a) + (left === "a" ? ` (or left out beside ${fd(b)})` : ""), "");
    check(c, "road.first_registration", E(rx) && (E(b) ? E(rr) : rr === fd(b) || left === "b" && E(rr) && sh === fd(a)), rr || rx && `${xl}: ${rx}`, E(b) ? "" : `${rl === "רישום ראשון" ? "" : rl + ": "}${fd(b)}` + (left === "b" ? ` (or left out beside ${fd(a)})` : ""), ""); }
  // ownership
  let pubSaw = null, pastX = null, handsX = 0, ownerX = "";   // what the page says of a former public vehicle, and what the value should take off for the car's past: for the value card below
  { const own = ordOwn((X.sets.owners || []).filter(r => !E(r.baalut)), R.baalut);
    // the current owner: the register's type when it names one; "נוכחי" goes on the log's last record only when it is that owner
    const regK = ownK(R.baalut), last = own[own.length - 1], inLog = !!last && (regK === "other" || sameOwnK(regK, ownK(last.baalut)));
    const curK = regK !== "other" ? regK : last ? ownK(last.baalut) : "";
    ownerX = cancelled ? "" : FLEET.includes(curK) ? "company" : curK === "dealer" ? "dealer" : "";   // a car that a firm or a dealer sells: for the buying steps below
    const card = cardOf(P, "overview", /^היסטוריית בעלויות$/), mirror = P.head.ownMirror;
    const road = EYE3 && usedR(R) && toD(R.rishum_rishon_dt) || ym(R.moed_aliya_lakvish) || ym(R.rishum_rishon_dt) || (isN(R.shnat_yitzur) ? new Date(N(R.shnat_yitzur), 0, 1) : null), floor = !road || road < new Date(2017, 0, 1);   // as the app (onRoad: the first registration before the year)
    // 22.11 (index.html handExtra, product ce2109e1; deep audit 19.11 c035): a current owner the log does not hold yet is one more hand, "at least"
    const extra = own.length > 0 && !cancelled && !inLog && !E(R.baalut) && regK !== "dealer";
    const hands = own.filter(r => !DEALER.test(r.baalut)), n = hands.length + (extra ? 1 : 0), fo = firstR(R);
    // one rental company and not a rental and then a lease: the log writes it "החכר" once it has sold the car. fast: the months a fleet's first owner held a car it sold on within three
    const rent0 = EYE && !floor && own.length > 0 && kindOf(fo) === "rental" && kindOf(own[0].baalut) === "lease";
    handsX = n;
    const spanO = i => { const f = d => d.getFullYear() * 12 + d.getMonth(), a = ym(own[i].baalut_dt), b = i < own.length - 1 ? ym(own[i + 1].baalut_dt) : inLog ? (cancelled ? ym(R.bitul_dt) : new Date()) : null; return a && b ? Math.max(0, f(b) - f(a)) : null; };
    const fast = EYE && !floor && own.length > 1 && FLEET.includes(kindOf(own[0].baalut)) && (!fo || kindOf(fo) === kindOf(own[0].baalut) || rent0) && spanO(0) !== null && spanO(0) <= 3 ? spanO(0) : null;
    const forO = m => (m < 1 ? "לכמה ימים" : (/^\d/.test(spanText(m)) ? "ל-" : "ל") + spanText(m)), CO = {rental: ["חברת השכרה", "רכב השכרה"], lease: ["חברת ליסינג", "רכב ליסינג"], company: ["חברה", "רכב חברה"]};
    // a used personal import's hands are its hands in Israel (index.html ownersLabel, 28.10)
    const inIL = /משומש/.test(String(R.mkoriut_nm || "") + String(R.sug_yevu || "")) ? " בישראל" : "";
    let exp = "";
    if (!n) exp = own.length && curK === "dealer" ? "אצל סוחר" : "";
    else if (n === 1) exp = hands.length === 1 && !floor && (!fo || kindOf(fo) === kindOf(hands[0].baalut) || rent0 && hands[0] === own[0]) ? "יד ראשונה" + inIL : "יד אחת במאגר";
    else exp = `${floor || extra ? "לפחות " : ""}יד ${ORD[n] || n}${inIL}`;
    const ev = `log=${own.map(r => `${r.baalut}@${r.baalut_dt}`).join(">")} road=${R.moed_aliya_lakvish || ""} mkoriut=${fo}${extra ? ` +current "${R.baalut}" not in the log` : ""}`;
    if (mirror) NOTES.push(`${c.id}: ownership from the app's mirror (API returned no rows to the app); my API rows=${own.length}`);
    else {
      // the new look keeps the hand alone as the figure and the rest under it: "יד (לפחות)", "יד (במאגר)", "יד (בישראל, לפחות)"
      const fh = P.head.facts4.find(f => /^יד( \(|$)/.test(f.k)) || {k: "", v: ""}, h4 = fh.v, more = (fh.k.match(/\((.+)\)/) || ["", ""])[1].split(", ");
      const shown = FX ? (!h4 || /^(לפחות|אצל)/.test(h4) ? h4 : `${more.includes("לפחות") ? "לפחות " : ""}יד ${h4}${["במאגר", "בישראל"].filter(x => more.includes(x)).map(x => " " + x).join("")}`) : card ? card.count : "";
      check(c, "owners.hands", shown === exp, shown, exp, ev);
      const pill = P.head.pills.find(p => /יד |אצל סוחר/.test(p)) || "";
      if (!FX) check(c, "owners.hands_pill", pill === exp, pill, exp, "");
      else if (card) { const exV = inLog ? `${cancelled ? "האחרון" : "הנוכחי"} מ-${fd(last.baalut_dt)}` : exp; check(c, "owners.row_value", sp(card.val) === sp(exV), card.val || "(nothing)", exV, ev); }
      // the current record carries the register's type when it names another fleet kind (deep audit 12/2026: "rental company now" beside "החכר")
      const regN = r => regK !== "other" && regK !== ownK(r.baalut) ? ` · במאגר הרכבים: ${sp(R.baalut)}` : "";
      const expTl = own.slice().reverse().map((r, i) => `${fd(r.baalut_dt)} ${sp(r.baalut)}${i === 0 && inLog ? regN(r) + (cancelled ? "אחרון" : "נוכחי") : ""}`).join(" / ");
      const shTl = card ? card.timeline.map(t => `${t.time} ${t.text}`).join(" / ") : "";
      { const one = s => sp(s).replace(/ · /g, ", ").replace(/ ?(נוכחי|אחרון)(?= \/ |$)/g, " $1"); check(c, "owners.timeline", one(shTl) === one(expTl), shTl, expTl, ""); }   // the new look parts a line with commas
      // months held: to the next transfer's month, the current owner to this month (or to the month the car left the road)
      const mon = d => d.getFullYear() * 12 + d.getMonth(), endD = cancelled ? ym(R.bitul_dt) : new Date();
      const expDur = own.map((r, i) => { const a = ym(r.baalut_dt), b = i < own.length - 1 ? ym(own[i + 1].baalut_dt) : inLog ? endD : null;
        return a && b ? spanText(Math.max(0, mon(b) - mon(a))) + (i < own.length - 1 ? "" : cancelled ? (exTaxi && TAXI_ROW ? ", עד שהמספר בוטל" : ", עד שהרכב ירד מהכביש") : ", עד היום") : ""; }).reverse().join(" / ");
      const shDur = card ? card.timeline.map(t => t.dur).join(" / ") : "";
      if (own.length) check(c, "owners.durations", sp(shDur) === sp(expDur), shDur, expDur, own.map(r => r.baalut_dt).join(">"));
      // the new look draws the owners as one line, each part as long as the months held and a fleet's part marked, only where every month is known
      if (LOOK && own.length > 1) { const held = own.map((r, i) => { const a = ym(r.baalut_dt), b = i < own.length - 1 ? ym(own[i + 1].baalut_dt) : inLog ? endD : null; return a && b ? Math.max(0, mon(b) - mon(a)) : null; });
        const say = (b, d, y, g) => `${sp(b)} ${d}${y ? " (fleet)" : ""} ${g}`, exL = held.includes(null) ? [] : own.map((r, i) => say(r.baalut, fd(r.baalut_dt), /השכר|ליסינג|החכר|מונית|לימוד/.test(r.baalut), Math.max(1, held[i])));
        const shL = ((P.tabs.overview.rows.find(r => r.t === "היסטוריית בעלויות") || {}).life || []).map(e => say(e.b, e.d, e.y, e.g)); check(c, "owners.life", shL.join(" / ") === exL.join(" / "), shL.join(" / ") || "(no line)", exL.join(" / ") || "(no line)", ev); }
      // a car off the road names its last owner, not a current one (index.html ownNowKey, 28.10)
      const nowKey = cancelled ? "בעלות אחרונה" : "בעלות נוכחית";
      if (own.length) check(c, "owners.now_line", (card ? card.ownNow : "") === (inLog ? "" : `${nowKey}: ${sp(R.baalut)}`), card ? card.ownNow : "", inLog ? "(none)" : `${nowKey}: ${sp(R.baalut)}`, `register "${R.baalut || ""}" log last "${last ? last.baalut : ""}"`);
      if (!own.length && !E(R.baalut)) { const cur = factOf(P, "overview", /^בעלות$/, nowKey), row = FX ? (cardOf(P, "overview", /^בעלות$/) || {val: ""}).val : cur;   // version B says it on the closed row too
        check(c, "owners.current_no_log", sp(cur) === sp(R.baalut) && sp(row) === sp(R.baalut), cur + (row === cur ? "" : ` (closed row: ${row})`), R.baalut, ""); }
    }
    if (!mirror && !X.errs.owners && !P.head.lost.includes("owners")) {
      const seen = re => ins.filter(t => re.test(t)).join(" | "), fn = /^ביס לנהיגה/.test(fo) ? EYE2 ? "לימוד נהיגה" : "בית ספר לנהיגה" : fo, fk = fo ? kindOf(fn) : "", logT = own.map(r => String(r.baalut)).join(" ");
      // how the car began, only where the log does not say it by itself
      const told0 = rent0 && fast !== null && !(inLog ? own.slice(0, -1) : own).some((r, i) => i > 0 && kindOf(r.baalut) === "lease" && !(spanO(i) !== null && spanO(i) <= 3));   // said by the line on its short time
      const exF = fk === "rental" ? (/השכר/.test(logT) || told0 ? "" : "רכב השכרה") : fk === "lease" ? (/ליסינג|החכר/.test(logT) ? "" : "רכב ליסינג") : fk === "special" ? (EYE2 && !/מונית/.test(fn) ? "רכב " : "") + fn : fk === "company" ? (/חברה/.test(logT) ? "" : "רכב חברה") : "";
      check(c, "insight.first_use", seen(/^התחיל את דרכו כ/) === (exF && "התחיל את דרכו כ" + exF), seen(/^התחיל את דרכו כ/) || "(none)", exF ? "התחיל את דרכו כ" + exF : "(none)", ev);
      // the log's own word for the rental company stands under the finding, and in the ownership card beside the first owner; one that sold the car within three months did not rent it out
      if (EYE && fk) { const W = 'ביומן הבעלויות החברה רשומה כ"החכר".', Q = CO[fk] ? `הרכב נרשם על ${CO[fk][0]} רק ${fast === null ? "" : forO(fast)}, ואז נמכר הלאה. במחירונים הוא עדיין נחשב ${CO[fk][1]}, וזה מוריד מהמחיר.` : "";
        const f1 = sp((cardOf(P, "overview", /^(היסטוריית בעלויות|בעלות)$/) || {}).firstSay || ""), t1 = exF === "רכב השכרה" ? tell("התחיל את דרכו כרכב השכרה") : null, bad = t => t.includes(W) !== rent0 || (fast !== null && Q ? !t.includes(Q) : t.includes("ואז נמכר הלאה"));
        check(c, "owners.first_text", !bad(f1), f1.slice(0, 130) || "(no text)", [fast !== null && Q ? Q : "(what the kind says)", rent0 && W].filter(Boolean).join(" "), ev);
        if (t1 !== null) check(c, "insight.first_text", !bad(t1.slice(0, 330)), t1.slice(0, 130), [fast !== null && Q ? Q : "(what the kind says)", rent0 && W].filter(Boolean).join(" "), ev); }
      // a car taught in, a tour car: what the use means, by this car's gearbox, motor and log (25.12.2026: a worn clutch was told of an automatic car, "a driving school" of a teacher's own car)
      if (EYE2 && fk === "special") { const L = /^ביס לנהיגה/.test(fo), stay = !cancelled && !floor && own.length === 1 && inLog, uses = !L ? [`הרכב שימש ${/מונית/.test(fn) ? "כמונית" : "ל" + fn}. שימוש כזה מוריד את ערך הרכב.`]
          : [...new Set(Ws.map(w => { const hand = !E(w.automatic_ind) && String(w.automatic_ind).trim() !== "1"; return `הרכב שימש ללימוד נהיגה: נהגים מתחילים רבים${evR(pickE(R.sug_delek_nm, w.delek_nm)) ? " והרבה שעות נסיעה בעיר" : `, הרבה שעות נסיעה בעיר ובלאי גבוה ${hand ? "במצמד, " : ""}בבלמים ובתיבה`}. זה מוריד את ערך הרכב.${stay ? " לפי יומן הבעלויות הוא עוד אצל הבעלים הראשון, ולכן ייתכן שעדיין מלמדים בו." : ""}`; }))];
        const f1 = sp((cardOf(P, "overview", /^(היסטוריית בעלויות|בעלות)$/) || {}).firstSay || ""), t1 = tell("התחיל את דרכו כ" + exF);
        check(c, "owners.use_text", uses.some(u => f1 === u && t1.startsWith(u)) && (!L || LOOK && cancelled || /(?:שאלו|כדאי לשאול) עד מתי לימדו ברכב, וכמה ק״מ היו לו אז\./.test(t1)), `${f1.slice(0, 170)} / ${t1.slice(0, 170)}`, uses.join(" or "), `gear=${Ws.map(w => w.automatic_ind ?? "").join("|")} fuel=${R.sug_delek_nm || ""} ${ev}`); }
      if (EYE2 && P.tabs.buy && !cancelled) { const on = P.tabs.buy.text.includes("עד מתי לימדו ברכב נהיגה, וכמה ק״מ היו לו אז?"), L = /^ביס לנהיגה/.test(fo); check(c, "buyer.learn_asked", on === L, on ? "asked" : "(not asked)", L ? "asked: the car was taught in" : "(not asked)", ev); }
      // a used import's owners abroad stand in no register here: said under its log, and of no other car
      if (EYE2 && own.length) { const on = ((cardOf(P, "overview", /^היסטוריית בעלויות$/) || {}).notes || []).some(t => t.includes("הרכב יובא משומש, ובעלים קודמים בחו״ל לא רשומים ביומן.")); check(c, "owners.used_note", on === usedR(R), on ? "said" : "(not said)", usedR(R) ? "said: a used import" : "(not said)", ev); }
      // four hands and more, by their pace (the new look) or by the hand
      const a0 = own.length ? ym(own[0].baalut_dt) : null, yrs = a0 ? Math.max(1, Math.round(monthsB(a0, now) / 12)) : 0;
      const exP = n < 4 ? "" : !LOOK || cancelled || !a0 ? exp : floor || extra ? `לפחות ${n} בעלים${inIL} מאז ${a0.getFullYear()}` : `${n} בעלים${inIL} ${yrs === 1 ? "בשנה אחת" : yrs === 2 ? "בשנתיים" : `ב-${yrs} שנים`}`;
      check(c, "insight.owners_pace", sp(seen(/^(?:לפחות )?(?:\d+ בעלים|יד )/)) === sp(exP), seen(/^(?:לפחות )?(?:\d+ בעלים|יד )/) || "(none)", exP || "(none)", ev);
      const lm = last ? ym(last.baalut_dt) : null, late = own.length > 1 && !!lm && monthsB(lm, now) < 6, TN = "החליף בעלים לאחרונה";
      check(c, "insight.new_owner", late === ins.includes(TN) && (!late || tell(TN).includes(`הייתה ב-${fd(last.baalut_dt)}.`)), ins.includes(TN) ? `${TN}: ${tell(TN).slice(0, 60)}` : "(none)", late ? `${TN}: ${fd(last.baalut_dt)}` : "(none)", ev);
    }
    { const lb = EYE2 && kindOf(fo) === "special" ? "שימוש ראשון" : "בעלות ראשונה", sh = ((cardOf(P, "overview", /^(היסטוריית בעלויות|בעלות)$/) || {}).firstOwn || "").replace(new RegExp(`^${lb}: `), ""), ex = /^ביס לנהיגה/.test(fo) ? EYE2 ? "לימוד נהיגה" : "בית ספר לנהיגה" : fo;
      check(c, "owners.first_owner", sp(sh) === sp(ex), sh, ex, ""); }
    // what the value takes off for the car's past, and why (index.html costs, pastOff; 24.12.2026): 17% for a rental, leasing or company first owner and 11% for one that sold within a year, 30% for a
    // driving school or another special use; half as much for a later owner of another such kind; 30% together at most
    if (PAST && !mirror) { const PC = {rental: 17, lease: 17, company: 17, special: 30}, byReg = kindOf(fo) !== "other", k1 = byReg ? kindOf(fo) : !floor && own.length ? kindOf(own[0].baalut) : "other";
      const mo = d => d.getFullYear() * 12 + d.getMonth(), at = i => mo(ym(own[i].baalut_dt)), h1 = floor || !own.length || kindOf(own[0].baalut) !== k1 && !rent0 ? null : own.length > 1 ? at(1) - at(0) : inLog ? mo(new Date()) - at(0) : null;
      const k2 = own.slice(byReg || !floor ? 1 : 0, -1).map(r => kindOf(r.baalut)).filter(k => PC[k] && k !== k1).sort((x, y) => PC[y] - PC[x])[0];
      let a = !PC[k1] ? 0 : k1 !== "special" && h1 !== null && h1 <= 12 ? 11 : PC[k1], b = !k2 ? 0 : k2 === "special" ? 15 : 8; const sum = a + b;
      if (sum > 30) { a = Math.round(a * 30 / sum); b = Math.round(b * 30 / sum); }
      const N1 = {rental: "רכב השכרה", lease: "רכב ליסינג", company: "רכב חברה", special: "בשימוש ייעודי"};
      const w1 = !a ? "" : k1 === "special" ? /לנהיגה|לימוד/.test(fo) ? "התחיל כרכב לימוד נהיגה" : "התחיל בשימוש ייעודי" : "התחיל כ" + N1[k1], w2 = !b ? "" : `היה ${a ? "בהמשך" : "בעבר"} ${N1[k2]}`;
      pastX = {line: sum ? `ההערכה כבר כוללת הפחתה של כ-${Math.round((1 - (1 - a / 100) * (1 - b / 100)) * 100)}%, כי הרכב ${[w1, w2].filter(Boolean).join(" ו")}.` : "", rental: k1 === "rental" || k2 === "rental", ev}; }
    // a car the two history registers do not hold says why (24.12.2026). They hold private cars up to 3.5 tonnes that are on the road now and went on it from 2017 on, and no public vehicle;
    // one that should be there and is not is a former public vehicle: its registration instruction is empty too (every private car on the road since 2013 has one), or its trim says TAXI
    if (SAID && !mirror && !P.head.lost.some(k => /^(owners|tech|public)$/.test(k)) && ![X.errs.owners, X.errs.tech, X.errs.public].some(Boolean)) {
      const bare = !(X.sets.owners || []).length && !(X.sets.tech || []).length, com = /^M/.test(sdR(R)), over = [...new Set(Ws.map(w => N(firstPosE(R.mishkal_kolel, w.mishkal_kolel)) > 3500))];
      // a private car of 2017 on with no sign of a public past is told the plain fact, from its third month on the road (some 330 cars)
      const m = ym(R.moed_aliya_lakvish), up = !!m && (today.getFullYear() - m.getFullYear()) * 12 + today.getMonth() - m.getMonth() + (today.getDate() - 1) / 30 >= 3;
      const why = (big, was) => !bare || cancelled || !X.primary || X.primary === "heavy" ? "" : pubUse ? "a public vehicle" : X.primary === "moto" ? miniR(R) ? "a small car" : "a two-wheeler" : EYE3 && com ? "a commercial car" : floor || com && !big ? "from 2017" : inactive && !com ? "active only" : big ? "up to 3.5 t" : X.primary === "active" && up && (!was || EYE3 && named) ? "this car" : "";
      const named = TAXI.test(String(R.ramat_gimur || ""));   // told by the trim's name alone, the finding says nothing of the history, so this line has to
      const nt = (cardOf(P, "overview", /^בעלות$/) || {notes: []}).notes.find(t => /^משרד התחבורה (לא )?מפרסם בעלים/.test(t)) || "";
      const got = !nt ? "" : /של רכב ציבורי/.test(nt) ? "a public vehicle" : /של רכב דו-גלגלי/.test(nt) ? "a two-wheeler" : /של רכב זעיר/.test(nt) ? "a small car" : /של רכב מסחרי/.test(nt) ? "a commercial car" : /של הרכב הזה\. /.test(nt + " ") ? "this car" : /רק לרכב פעיל/.test(nt) ? "active only" : /רק לרכב פרטי עד 3\.5 טון/.test(nt) ? "up to 3.5 t" : /רק לרכב פרטי שעלה לכביש מ-2017/.test(nt) ? "from 2017" : "?";
      const since = !!m && m.getFullYear() >= 2013, white = /לבן|שנהב/.test(String(R.tzeva_rechev || ""));
      const row0 = (X.sets.active || [])[0] || {}, noInstr = "horaat_rishum" in row0 && E(row0.horaat_rishum);   // the register's own row: an empty column says it, a column that is gone says nothing
      // of the cars with no instruction, the diesels and the white ones of 2017 on were public vehicles; a petrol car of another colour, or of 2013-2016, is not said to be one
      const dz = [...new Set(Ws.map(w => /דיזל|סולר/.test(String(pickE(R.sug_delek_nm, w.delek_nm) || ""))))];
      const was = (big, d) => cancelled || pubUse || !/^(active|inactive)/.test(X.primary || "") ? "" : named ? "a taxi" : X.primary === "active" && since && (floor || bare) && noInstr && !com && !imp && !big && (d || white && !floor) ? white ? "a taxi" : "a public vehicle" : "";
      oneOf("owners.past_note", got, over.flatMap(b => dz.map(d => why(b, was(b, d)))), sp, `history rows=${(X.sets.owners || []).length}+${(X.sets.tech || []).length} road=${R.moed_aliya_lakvish || ""} type=${R.sug_degem || ""} ${regs}`);
      const it = (cardOf(P, "overview", /^מידע חשוב/) || {items: []}).items, saw = it.includes("ייתכן שהרכב היה מונית") ? "a taxi" : it.includes("ייתכן שהרכב שימש כרכב ציבורי") ? "a public vehicle" : "";
      oneOf("insight.was_public", saw, over.flatMap(b => dz.map(d => was(b, d))), sp, `instruction=${noInstr ? "none" : "horaat_rishum" in row0 ? "set" : "no such column"} trim=${named ? "TAXI" : "-"} colour=${R.tzeva_rechev || ""} fuel=${R.sug_delek_nm || ""} road=${R.moed_aliya_lakvish || ""} history rows=${(X.sets.owners || []).length}+${(X.sets.tech || []).length} ${regs}`);
      pubSaw = saw; }
    if (own.length && !inLog)
      NOTES.push(`${c.id} ${mask(c.plate)}: source: the register's current owner "${R.baalut}" is not in the log's last month (last record "${last.baalut}" ${last.baalut_dt})`);
    // insights the ownership log drives
    const past = (inLog ? own.slice(0, -1) : own).map(r => String(r.baalut));
    if (!mirror && !own.length && X.sets.owners && !X.errs.owners) {
      const ins = (cardOf(P, "overview", /^מידע חשוב/) || {items: []}).items, dealerNow = curK === "dealer";
      check(c, "owners.insight_dealer_now", dealerNow === ins.includes("הרכב רשום כעת על סוחר"), ins.join(" | ").slice(0, 120), dealerNow ? "הרכב רשום כעת על סוחר" : "(none)", `no log rows, register "${R.baalut || ""}"`);
      if (EYE) { const w = cancelled || !FLEET.includes(curK) || pubUse && curK !== "rental" ? "" : `הרכב רשום כעת על ${CO[curK][0]}`, t = ins.filter(x => /^הרכב רשום כעת על חבר/.test(x)); check(c, "owners.insight_company_now", t.join(" | ") === w, t.join(" | ") || "(none)", w || "(none)", `no log rows, register "${R.baalut || ""}"`); }
    }
    if (!mirror && own.length) {
      const ins = (cardOf(P, "overview", /^מידע חשוב/) || {items: []}).items;
      check(c, "owners.insight_rental", past.some(t => /השכר/.test(t)) === ins.includes("היה רכב השכרה"), ins.join(" | ").slice(0, 120), past.some(t => /השכר/.test(t)) ? "היה רכב השכרה" : "(none)", "");
      // an owner held for 3 months or less (to the next transfer's month) is a registration before delivery and makes no lease or dealer line
      const monA = d => d.getFullYear() * 12 + d.getMonth(), endA = cancelled ? ym(R.bitul_dt) : new Date();
      const span = i => { const a = ym(own[i].baalut_dt), b = i < own.length - 1 ? ym(own[i + 1].baalut_dt) : inLog ? endA : null; return a && b ? Math.max(0, monA(b) - monA(a)) : null; };
      const held = i => span(i) == null || span(i) > 3, road = ym(R.moed_aliya_lakvish), a0 = ym(own[0].baalut_dt);
      const newAtFirst = !!road && !!a0 && Math.abs(monA(a0) - monA(road)) <= 1;
      const pl = past.some((t, i) => /החכר|ליסינג/.test(t) && held(i) && !(rent0 && i === 0));
      const sl = !pl && past.some((t, i) => /החכר|ליסינג/.test(t) && !held(i)), slT = /החכר|ליסינג/.test(past[0] || "") && !held(0) ? "כנראה נמכר כיד 2, 0 ק״מ" : "נרשם לזמן קצר על חברת ליסינג";
      check(c, "owners.insight_short_lease", sl === ins.includes(slT), ins.join(" | ").slice(0, 120), sl ? slT : "(none)", "");
      check(c, "owners.insight_lease", pl === ins.includes("היה רכב ליסינג"), ins.join(" | ").slice(0, 120), pl ? "היה רכב ליסינג" : "(none)", pl ? "a past log record is " + past.filter(t => /החכר|ליסינג/.test(t)).join(",") : "");
      const coNow = EYE ? !cancelled && FLEET.includes(curK) && (own.length > 1 || !pubUse) : own.length > 1 && FLEET.includes(curK), dealerNow = curK === "dealer", wasDealer = !dealerNow && past.some((t, i) => DEALER.test(t) && !(i === 0 && !held(0) && newAtFirst));
      // a leasing company now is named as one (deep audit 12/2026: beside "היה רכב ליסינג", "company" read as if the lease had ended)
      // one line names the current fleet owner: a rental company on a car on the road (a flag), else a leasing company, else a company
      const coT = curK === "rental" && !cancelled ? "הרכב רשום כעת על חברת השכרה" : coNow && curK === "lease" ? "הרכב רשום כעת על חברת ליסינג" : coNow ? "הרכב רשום כעת על חברה" : "";
      const nowT = ins.filter(t => /^הרכב רשום כעת על חבר/.test(t));
      check(c, "owners.insight_company_now", coT ? nowT.length === 1 && nowT[0] === coT : !nowT.length, nowT.join(" | ") || "(none)", coT || "(none)", `current owner ${curK} (register "${R.baalut || ""}")`);
      check(c, "owners.insight_dealer_now", dealerNow === ins.includes("הרכב רשום כעת על סוחר"), ins.join(" | ").slice(0, 120), dealerNow ? "הרכב רשום כעת על סוחר" : "(none)", `current owner ${curK} (register "${R.baalut || ""}")`);
      check(c, "owners.insight_was_dealer", wasDealer === ins.includes("היה אצל סוחר"), ins.join(" | ").slice(0, 120), wasDealer ? "היה אצל סוחר" : "(none)", "");
      const newDealer = !dealerNow && !wasDealer && DEALER.test(past[0] || "") && !held(0) && newAtFirst;
      // a short first leasing record shows the same title (owners.insight_short_lease checks that one): when it is shown, one such title is the lease's
      const zk = "כנראה נמכר כיד 2, 0 ק״מ", leaseZk = sl && slT === zk && ins.includes(zk), nZk = ins.filter(t => t === zk).length - (leaseZk ? 1 : 0);
      // and how long it says: a leasing owner's months together, or how short a first record was
      { const forS = m => (m < 1 ? "לכמה ימים" : (/^\d/.test(spanText(m)) ? "ל-" : "ל") + spanText(m)), isL = t => /ליסינג|החכר/.test(t), mL = past.reduce((a, t, i) => a + (isL(t) && held(i) && !(rent0 && i === 0) ? span(i) || 0 : 0), 0), shI = past.findIndex((t, i) => isL(t) && !held(i));
        const exS = [mL && `היה בליסינג (${spanText(mL)}).`, sl && `נרשם על ${rent0 && shI === 0 ? "חברת השכרה" : "חברת ליסינג"} רק ${forS(span(shI))}`, newDealer && `נרשם על סוחר רק ${forS(span(0))} `].filter(Boolean), said = sp(FC.text);
        if (exS.length) check(c, "owners.insight_spans", exS.every(t => said.includes(t)), (said.match(/היה בליסינג(?: \([^)]*\))?|נרשם על (?:חברת ליסינג|חברת השכרה|סוחר) רק (?:ל-\d+ חודשים|\S+ \S+)/g) || ["(not said)"]).join(" | "), exS.join(" | "), ""); }
      check(c, "owners.insight_new_dealer", nZk === (newDealer ? 1 : 0), ins.join(" | ").slice(0, 120), newDealer ? zk : "(none)", leaseZk ? "one such title is the short first lease's" : "");
    }
  }
  { const has = (X.sets.tag || []).length > 0, said = /לרכב יש תג חניה לנכה/.test(P.tabs.overview.text);
    if (X.sets.tag !== undefined && !X.errs.tag && !P.head.lost.includes("tag")) check(c, "tag.insight", has === said, "", "", "", true); }
  // open recalls on this car (the per-car list)
  { const ids = openIds.slice().sort();
    const card = cardOf(P, "recalls", /^ריקולים פתוחים לרכב הזה$/), shown = card ? card.recalls.map(r => (r.note.match(/מספר (\d+)/) || [])[1] || "?").sort() : [];
    const ban = P.head.banners.find(b => /ריקול/.test(b) && /פתוח/.test(b)) || "";
    check(c, "recalls.open", ids.join(",") === shown.join(","), shown.join(",") || "(none)", ids.join(",") || "(none)", X.errs.recall ? "my query failed: " + X.errs.recall : (X.sets.recall || []).length > ids.length ? `${(X.sets.recall || []).length} rows for ${ids.length} recalls` : "");
    const bn = ban ? (/יש ריקול פתוח|^ריקול( פתוח|: | שלא תוקן)/.test(ban) ? 1 : N((ban.match(/(\d+) ריקולים/) || [])[1])) : 0;
    check(c, "recalls.open_banner", bn === ids.length, ban.slice(0, 60) || "(no banner)", ids.length, "");
    // what the page says of an open recall (index.html REC_RULE, openRecallWhy; 24.12.2026): the list holds a car only when more than half a year has passed since the
    // importer's letter. A recall opened less than that ago says that the list has changed, and with it every sentence about it; the block of the test, the licence
    // and the transfer is a safety recall's, not a service campaign's
    if (ids.length) { const open = X.sets.recall || [], ages = open.map(r => toD(r.TAARICH_PTICHA)).filter(Boolean).map(d => Math.round((td - d) / 864e5));
      if (ages.length) check(c, "recalls.open_age", Math.min(...ages) >= 175, `${Math.min(...ages)} days since it was opened`, "more than half a year, as the page says of every open recall", open.map(r => `#${r.RECALL_ID} ${r.TAARICH_PTICHA || ""}`).join(" "));
      if (ban) { const safe = !cancelled && open.some(r => !/קמפיין/.test(String(r.SUG_RECALL || ""))), whyO = LOOK ? (sp((P.tabs.recalls || {}).text || "").match(/עברה יותר מחצי שנה.{0,160}/) || [""])[0] : ban;   // the new look: the row is short and leads to the tab, which says why
        check(c, "recalls.open_block", /עברה יותר מחצי שנה/.test(whyO) && /יכול לחסום/.test(whyO) === safe, whyO.slice(0, 140), safe ? "past half a year, and what the ministry may refuse" : "past half a year (a service campaign or a car off the road: no block)", open.map(r => r.SUG_RECALL || "").join(" | ")); } }
    // version B names the system of a single open recall in the row itself, as its register row or the recall list says it
    if (FX && ids.length === 1) { const sys = sysOfR(sp(pickE(((X.sets.recall || []).find(r => String(r.RECALL_ID).trim() === ids[0]) || {}).SUG_TAKALA, ((RECALL_LIST || []).find(r => String(r.RECALL_ID).trim() === ids[0]) || {}).SUG_TAKALA) || ""));
      const said = (ban.match(/^ריקול(?: פתוח)?: (.*)$/) || [])[1]; check(c, "recalls.open_title", !said || !!sys && said.startsWith(sys), ban.slice(0, 60), sys || "(no system named)", ""); }
    // version B keeps the banner's place on the other tabs by a thin line: an open recall, and recall data that did not load, are never missed there
    if (FX) { const has = (t, re) => P.tabs[t].lines.some(x => re.test(x)), want = ids.length === 1 ? /^ריקול פתוח/ : new RegExp("^" + ids.length + " ריקולים פתוחים"), others = P.head.tabs.filter(t => t !== "overview" && t !== "recalls" && P.tabs[t]);
      const off = others.filter(t => has(t, /^(ריקול פתוח|\d+ ריקולים פתוחים)/) !== ids.length > 0 || ids.length > 0 && !has(t, want) || has(t, /^מידע על ריקולים לא זמין/) !== recUnknown);
      check(c, "recalls.tab_lines", !off.length, off.map(t => `${t}: ${P.tabs[t].lines.join(" | ").slice(0, 60) || "(no line)"}`).join("; "), ids.length ? `the open recall line on ${others.join(", ")}` : recUnknown ? "the line that the recall data did not load" : "(no recall line)", ""); }
    for (const r of X.sets.recall || []) { const s = card && card.recalls.find(x => x.note.includes("מספר " + String(r.RECALL_ID).trim()));
      if (s && !E(r.TAARICH_PTICHA)) check(c, "recalls.open_date", s.note.includes("נפתח ב-" + fd(r.TAARICH_PTICHA)), s.note, "נפתח ב-" + fd(r.TAARICH_PTICHA), "");
      // the defect in the register's own words, and whom to call: the importer's name and phone (many are private people) are compared and never printed
      if (s) { const d = (RECALL_LIST || []).find(q => String(q.RECALL_ID).trim() === String(r.RECALL_ID).trim()) || {}, ex = FIRST ? toldR(recR(pickE(r.TEUR_TAKALA, d.TEUR_TAKALA) || "")) || sp(r.SUG_TAKALA) || "ריקול" : sp(pickE(r.TEUR_TAKALA, d.TEUR_TAKALA, r.SUG_TAKALA) || "ריקול"), who = [sp(d.YEVUAN_TEUR).replace(/(^|[ )])בע["'׳״]{0,2}מ?\.?$/, "$1"), E(d.TELEPHONE) ? "" : "טלפון " + sp(d.TELEPHONE)].filter(Boolean);
        check(c, "recalls.open_text", sp(s.b) === ex, sp(s.b).slice(-60), ex.slice(-60), "");
        if (who.length) check(c, "recalls.open_contact", who.every(x => nameEq(s.text).includes(nameEq(x))), "(hidden)", "(the recall's own importer and phone)", `#${r.RECALL_ID}`); } }
    if (!FX) check(c, "recalls.tab_count", P.head.hot === (ids.length && P.head.tabs.includes("recalls") ? String(ids.length) : ""), P.head.hot || "(none)", ids.length || "(none)", "the number on the tab");
    if (LOOK) { const n = ids.length, ex = n ? `${n === 1 ? "ריקול פתוח" : `${n} ריקולים פתוחים`} לרכב הזה | ${n}` : "", sh = card || P.head.hot ? `${card ? card.name : "(no card)"} | ${P.head.hot}` : ""; check(c, "recalls.open_count", sh === ex, sh || "(none)", ex || "(none)", "the card's title, and the number on the tab"); } }
  // model recalls: the recall list's rows that name this model, as the app lists them (one entry per defect and build range, the per-car list's reach)
  { const br = brandRe(R.tozeret_nm, R.tozar);
    // a car page lists only the model recalls to check with the importer: in the recalls tab when the car has one, else in the amber
    // "checked" line above the tabs; the model's recall history is on model pages only
    const hist = cardOf(P, "recalls", /^ריקולים שנפתחו לדגם$/), pend = cardOf(P, "recalls", /^כדאי לבדוק מול היבואן$/), line = P.head.line;
    const shown = [...(hist ? hist.rlist.map(s => ({...s, card: "hist"})) : []), ...(pend ? pend.rlist.map(s => ({...s, card: "pend"})) : []), ...(line ? line.rlist.map(s => ({...s, card: "pend"})) : [])];
    const knownOpen = !P.head.msgs.some(t => /מידע על ריקולים לא זמין/.test(t));   // the per-car list answered the app for this plate
    const meta = X.catMeta, hz = meta && meta.recHz && meta.recHz.id ? meta.recHz : null, held = meta && Array.isArray(meta.recIn) ? new Set(meta.recIn.map(Number)) : null;
    const links = X.catRec && X.catRec.l || null, lk = linkKeyR(R);
    const reach = r => { if (!hz) return "?"; const id = N(r.RECALL_ID);
      if (held && held.has(id)) return "listed";   // as the app since 22.11: the list holds every batch it names (spec item 3c)
      if (id > hz.id || (hz.from && id >= hz.from && !(hz.ids || []).includes(id))) return "fresh";
      if (!held || held.has(id)) return "listed";
      return N(r.SHNAT_RECALL) >= now.getFullYear() - ABSENT_YEARS ? "absent" : "nolist"; };
    // as the app since 22.11 (spec item 3a, afterRoad in index.html): a recall of cars built after this one went on the road is of other years
    const onRoadYM = (() => { const m = String(R.moed_aliya_lakvish || "").match(/^((?:19|20)\d{2})-(\d{1,2})/) || String(R.rishum_rishon_dt || "").match(/^((?:19|20)\d{2})-(\d{1,2})/);
      return m ? {m: +m[1] * 12 + +m[2] - 1, y: +m[1]} : !isNaN(y) ? {m: y * 12 + 11, y} : null; })();   // as the app (index.html onRoad): with only the production year, December of it
    const buildFrom = x => { const s = String(x || "").trim(); let m;
      if ((m = s.match(/^((?:19|20)\d{2})-(\d{1,2})(?:-(\d{1,2}))?/))) return {m: +m[1] * 12 + +m[2] - 1, d: +m[3] || 1};
      if ((m = s.match(/^(?:(\d{1,2})[/.])?(\d{1,2})[/.]((?:19|20)\d{2})$/))) return {m: +m[3] * 12 + +m[2] - 1, d: +m[1] || 1};
      const yy = recYear(s); return yy ? {y: yy} : null; };
    // within the very month it went on the road the registration's own day decides, where the two dates are of one month (25.12.2026: 98 of 70,893 cars had a recall of cars built later in it)
    const regDay = (d => EYE2 && d && onRoadYM && d.getFullYear() * 12 + d.getMonth() === onRoadYM.m ? d.getDate() : 31)(toD(R.rishum_rishon_dt));
    const lateBuild = r => { if (!onRoadYM) return false; const b = buildFrom(r.BUILD_BEGIN_A); return !!b && (b.m != null ? b.m > onRoadYM.m || b.m === onRoadYM.m && b.d > regDay : b.y > onRoadYM.y); };
    // a recall takes in cars that were built by then: of the year after the recall's own, only one whose build range ran into that year's June or later is still "may be" (the ministry's
    // list of 19,563 unfixed cars holds eight of the year after, all like that, and none later)
    const preBuilt = r => { const q = N(r.SHNAT_RECALL), e = buildFrom(r.BUILD_END_A); return EYE3 && q > 0 && (y - q >= 2 || y - q === 1 && !!e && e.m != null && Math.floor(e.m / 12) === q && e.m % 12 <= 4); };
    const fitsOf = r => { const from = recYear(r.BUILD_BEGIN_A), to = recYear(r.BUILD_END_A), near = !isNaN(y) && !!from && !!to && (y === to + 1 || y === from - 1) && !preBuilt(r);
      if (links && links[r.RECALL_ID] && links[r.RECALL_ID][lk]) return {fits: true, near: false, byList: true};
      if (lateBuild(r)) return {fits: false, near: false, afterRoad: true};
      return {fits: !isNaN(y) && from && to ? (y >= from && y <= to ? true : near ? null : false) : null, near}; };
    // what the app shows for one model recall: its card and its pill
    const expOf = r => { const f = fitsOf(r), k = reach(r), pending = knownOpen && f.fits !== false && (k === "fresh" || k === "absent");
      if (pending) return {card: "pend", pill: f.fits === true ? "בשנת הייצור" : f.near ? "שנה סמוכה" : "", dim: false, f, k};
      if (f.fits === false) return {card: "hist", pill: "שנים אחרות", dim: true, f, k};
      if (!knownOpen) return {card: "hist", pill: f.fits === true ? "כולל את שנת הייצור" : f.near ? "ייתכן שכולל את שנת הייצור" : "", dim: false, f, k};
      return {card: "hist", pill: (f.fits === true ? "בשנת הייצור, " : f.near ? "שנה סמוכה, " : "") + (k === "nolist" ? "אין רשימת רכבים" : "לא פתוח ברכב הזה"), dim: false, f, k}; };
    if (E(R.degem_cd)) NOTES.push(`${c.id}: no model code (${X.primary}): model recalls not looked up by the app`);
    else if (!RECALL_LIST) NOTES.push(`${c.id}: recall list not loaded`);
    else if (((P.tabs.recalls || {}).text || "").includes("רשימת הריקולים לדגם לא נטענה") || (line && line.text.includes("רשימת הריקולים לדגם לא נטענה"))) NOTES.push(`${c.id}: the app could not load the model's recall list (catalogue)`);
    else {
      const tk = x => String(x || "").toUpperCase().replace(/([A-Z])(\d)/g, "$1 $2").replace(/(\d)([A-Z])/g, "$1 $2").split(/[^A-Z0-9א-ת]+/).filter(Boolean);
      const LAT = new Set(["TOYOTA", "MAZDA", "HYUNDAI", "KIA", "SKODA", "SEAT", "AUDI", "BMW", "MERCEDES", "NISSAN", "HONDA", "SUZUKI", "SUBARU", "PEUGEOT", "CITROEN", "RENAULT", "OPEL", "FORD", "FIAT", "JEEP", "VOLVO", "LEXUS", "MITSUBISHI", "CHEVROLET", "VOLKSWAGEN", "VW", "TESLA", "BYD", "MG", "DACIA", "CUPRA", "MINI", "PORSCHE", "GEELY", "CHERY", "DS", "ALFA", "ROMEO"]);
      const kin = tk(R.kinuy_mishari), names = [kin, kin.length > 1 && LAT.has(kin[0]) ? kin.slice(1) : [], sp(R.degem_nm).length > 1 ? tk(R.degem_nm) : []].filter(n => n.length);
      const J = a => a.join(""), sub = (a, b) => a.length && b.length >= a.length && b.some((_, i) => a.every((t, j) => b[i + j] === t));
      const partsOf = r => String(r.DEGEM || "").split(/[,\/+;]/).map(x => x.trim()).filter(Boolean);
      // BMW's electric iX1 to iX3 are the X1 to X3 with another drive: a BMW row that names X<n> beside an electric BMW (IX, IX1, I4) covers them
      // (index.html recallParse; deep audit 12/2026: an iX2 beside the brake recalls of "IX,IX1,X1,X2,X5,X6,XM,5,7")
      const ixN = /ב ?מ ?וו|BMW/i.test(String(R.tozeret_nm || "")) ? (names.map(n => J(n).match(/^IX([1-3])(?!\d)/)).find(Boolean) || [])[1] : null;
      // a high-voltage battery recall is the electric or hybrid version's: a car whose model row says a plain engine (or a diesel with no row) is left
      // out of it (index.html HV_BATTERY, recallCar plainEngine; deep audit 12/2026: two battery recalls on a diesel Berlingo). Read as the app reads it, from
      // each row it can take as the car's model row: plainSome leaves the row out of the name match, plainAll asks that none is shown
      const plainOf = w => { const tech = String((w && w.technologiat_hanaa_nm) || R.technologiat_hanaa_nm || "").toUpperCase(), reg = String(R.sug_delek_nm || ""), fuelNm = String(reg || (w && w.delek_nm) || "").trim();
        const drive = /חשמלי/.test(tech) || fuelNm === "חשמל" ? "ev" : /PLUG|פלאג|נטען/.test(tech) || (!/היברידי/.test(tech) && (/חשמל\//.test(reg) || /חשמל\//.test(fuelNm))) ? "phev" : /היברידי/.test(tech) ? "hybrid" : tech || fuelNm ? "ice" : null;
        return drive === "ice" && (/רגיל/.test(tech) || !tech && /דיזל/.test(fuelNm)); };
      const plainSome = Ws.some(plainOf), plainAll = Ws.every(plainOf), hvR = r => HV_BATT.test(`${r.TEUR_TAKALA || ""} ${r.SUG_TAKALA || ""}`);
      // BMW and Mercedes recalls name a car by a designation: the series digit ("3", "2 3 4", "5,7", the E46 and its kin) or a model code in a row of them ("X5M X6M X5 X6"),
      // a class with or without its chassis number ("S CLASS 223", "GLE 167", "205 213 238"). With another model's name beside it, it is not one; a short unknown word
      // is a slip of typing and passed over ("SQE SUV"). A powertrain word ("E CLASS HYBRID") asks for more than a name, so such a row is not demanded
      const wordsOf = s => String(s || "").toUpperCase().split(/\s+/).map(w => w.replace(/[^A-Z0-9א-ת]/g, "")).filter(Boolean);
      const desig = (() => { const mk = String(R.tozeret_nm || ""), dg = String(R.degem_nm || "").toUpperCase(), w0 = wordsOf(R.kinuy_mishari); while (w0.length > 1 && (LAT.has(w0[0]) || /^(MERCEDESBENZ|BENZ|AMG)$/.test(w0[0]))) w0.shift();
        const t0 = w0[0] || "", brandIs = (r, re) => re.test(String(r.TOZAR_TEUR || "").trim()), split = r => partsOf(r).map(p => p.toUpperCase()); let m;
        if (/ב ?מ ?וו|BMW/i.test(mk)) { const code = /^(X[1-7]M?|XM|I[3-8]|IX[1-3]?|Z[34]|M[2-8])$/, OLD = {E46: "3", E60: "5", E61: "5", E63: "6", E64: "6", G11: "7", G12: "7"};
          const mine = (m = t0.match(/^M?([1-8])\d\d[A-Z]*$/) || t0.match(code) || t0.match(/^(X[1-7]|I[3-8]|IX[1-3]?|Z[34]|M[2-8])(?:M?\d{2}[A-Z]{0,2}|COMP\w*)$/) || t0.match(/^([1-8])SERIES$/)
            || w0.join("").match(/^(X[1-7]|IX[1-3]?|I[3-8]|Z[34])[XSE]DRIVE/) || dg.match(/^([1-8])\d\d[A-Z]{1,2}\d/) || dg.match(/^(Z[34])[A-Z]/)) && m[1];
          return mine && (r => { if (!brandIs(r, /^BMW/i)) return false;
            const d = split(r).map(p => wordsOf(p.replace(/\bE (\d\d)\b/g, "E$1")).map(x => /^[1-8]$/.test(x) || code.test(x) ? x : OLD[x] || (/^SERIES?$/.test(x) ? "" : null))).filter(x => !x.includes(null)).flat();
            return d.includes(mine) || /^IX[1-3]$/.test(mine) && d.includes(mine.slice(1)) && d.some(x => /^I(X\d?|\d)$/.test(x)); }); }
        if (/מרצדס|MERCEDES|די+מלר ?קרי+זלר/i.test(mk)) { const CLS = "EQ[ABCESTV]|GL[ABCEKS]|CL[AEKS]|SL[CKRS]|GL|CL|SL|ML|GT|[ABCEGRSVX]", one = new RegExp(`^(${CLS})(\\d{3})?$`), ch = (dg.match(/^(\d{3})\.?\d{3}/) || [])[1] || null;
          const mine = (t0.replace(/(CLASS|KLASSE)$/, "").match(new RegExp(`^(${CLS})(?:\\d+[A-Z0-9]*)?$`)) || [])[1] || (/^GT[SCR]$/.test(t0) ? "GT" : null);
          return (mine || ch) && (r => brandIs(r, /^MERCEDES/i) && split(r).some(p => { const d = [];
            for (const x0 of wordsOf(p.replace(/(CLASS|KLASSE)\s*(\d{3})\b/g, " $2").replace(/\bS-CUPE\b/, "S COUPE"))) { const x = x0.replace(/(CLAS+|KLASSE)$/, "") || x0;
              if (/^(EV|BEV|HEV|PHEV|MHEV)$/.test(x)) return false;
              if ((m = x.match(one))) d.push({c: m[1], ch: m[2] || null}); else if (/^\d{3}$/.test(x)) { const l = d[d.length - 1]; if (l && l.c && !l.ch) l.ch = x; else d.push({c: null, ch: x}); }
              else if (/^[A-Z]{4,}$/.test(x) && !/^(CLAS+|KLAS+E?|COUPE|CUPE|CABRIO|CABRIOLET|CONVERTIBLE|ROADSTER|DOORS?|LONG)$/.test(x)) return false; }
            if (/\b4[- ]?DOORS?\b|\bGT 4\b/.test(p)) for (const x of d) if (x.c === "GT" && !x.ch) x.ch = "290";   // the four-door GT is the X290
            if (/COUPE|CUPE/.test(p) && d.length === 1 && d[0].c === "S" && !d[0].ch) d[0] = {c: null, ch: /^217\.?4/.test(dg) ? "-" : "217"};   // the S coupe is the C217; 217.4 is the cabriolet
            return d.some(x => x.c ? x.c === mine && (!x.ch || !ch || x.ch === ch) : x.ch === ch); })); }
        return null; })();
      // the model with the car's own trim, body or engine behind it ("COROLLA" for a COROLLA TERRA, "RAV4" for a RAV4 PLUG-IN, "WRANGLER" for a WRANGLER 4XE) is this car's recall
      // as well, and so is its name with a generation code ("QASHQAI J12", "TUCSON NX4E"): a third of the recalls the page ties to the cars on the road by their name were never
      // demanded of it (tools/recall-names.mjs asks both about every model of the catalogue). Not where the next word makes another model (COROLLA CROSS, RANGE ROVER SPORT,
      // IONIQ 5), or where the maker's list itself names a longer model that this car is, or may be
      const OTHER = /^(CROSS|CROSSBACK|CUSTOM|CONNECT|COURIER|SPORT|SPORTSVAN|SPACE|SPACETOURER|CC|VERSO|AIRCROSS|PICASSO|CACTUS|PLUS|MACH|SCENIC|MAX|IQ|IQL|GRAND|PRADO|GT|VAN|ALLROAD|STEPWAY|TREK|TRAC|PRO|MAXI|LONG)$/,
        MAKES = /(PICASSO|SPACETOURER|AIRCROSS|VERSO|CUSTOM|CONNECT|COURIER|PRADO|CROSSS?PO|CRSPO|ETRO)/, NUMBERED = /^(IONIQ|MODEL|TIGGO|ATTO|ARRIZO|OMODA|JAECOO|SEAL|DOLPHIN|LYNK|ZEEKR|AVATR|AION|DEEPAL|GEOMETRY|GENESIS|ID|EV|EQ|IX)$/,
        GENERIC = /^(GRAND|LAND|RANGE|SANTA|NEW|CITY|SPORTS?|CROSS|SUPER|MINI|GT|RS|AMG|MODEL)$/, LEX = /^(CT|ES|GS|GX|HS|IS|LC|LM|LS|LX|NX|RC|RX|RZ|SC|TX|UX)$/;
      const SLIPS = [[/\bTUSCON\b/g, "TUCSON"], [/\bCOROLA\b/g, "COROLLA"], [/\bHIBRID\b/g, "HYBRID"], [/\bX-TRAIK\b/g, "X-TRAIL"], [/\bSPART\b/g, "SPARK"], [/\bCRUSIER\b/g, "CRUISER"], [/\bHASHTAG ONE\b/g, "1"], [/\bHASHTAG THREE\b/g, "3"], [/\bHASHTAG FIVE\b/g, "5"], [/\bTOWN (?:AND|&) COUNTRY\b/g, "TOWN COUNTRY"], [/\bJOURNY\b/g, "JOURNEY"], ...(/מזדה|מאזדה/.test(String(R.tozeret_nm || "")) ? [[/^\s*B[KLMNP](?:\s+3)?\s*$/, "3"]] : []),
        ...(/יפ|קרי+זלר/.test(String(R.tozeret_nm || "")) ? [[/\bLIBERTY\b|\bCH(?:E?R+OKEE?|ER(?:O(?:KE?)?)?|EORKEE)\b/g, "CHEROKEE"], [/\bG(?:R(?:A?ND|A[DN][NDG]*)?)?\.? ?(?=CHEROKEE)/g, "GRAND "], [/\bWA?R[AE]NGLER\b/g, "WRANGLER"]] : []),
        ...(/רובר/.test(String(R.tozeret_nm || "")) ? [[/\bR(?:[AE]NG?E?)?[. -]+R(?:OVER)?(?![A-Z])\.?/g, "RANGE ROVER "], [/\bDISCOVRY\b/g, "DISCOVERY"], [/\bEVO(?:QE|UQE)?\b/g, "EVOQUE"], [/RANGE ROVER +(?=EVOQUE|VELAR)/g, ""]] : [])];
      const tkR = x => tk(SLIPS.reduce((t, [re, to]) => t.replace(re, to), String(x || "").toUpperCase()));
      const PT = /(?:HYBRIDE?|HSD|HEV|PHEV|MHEV|PLUGIN|BEV|EV|ELECTRIC|4XE)$/, bare = j => { while (PT.test(j) && j.replace(PT, "")) j = j.replace(PT, ""); return j; };   // a name without its powertrain
      const front = a => { let n = a.slice(); while (n.length > 1 && (LAT.has(n[0]) || /^(NEW|GR|JEEP|DODGE|CHRYSLER|RAM|INFINITI|LINCOLN|CADILLAC|BUICK|GMC|SMART|JAGUAR|HUMMER)$/.test(n[0]) || n[0] === "MODEL" && /TESLA/.test(String(br || "")))) n = n.slice(1); return n; };
      const voc = new Set((RECALL_LIST || []).filter(r => br && br.test(String(r.TOZAR_TEUR || ""))).flatMap(r => partsOf(r).map(x => bare(J(front(tkR(x))))))), own = front(tkR(R.kinuy_mishari));
      const lead = p0 => { const p = front(p0), a = J(p), o = J(own); if (!a || GENERIC.test(a)) return false;
        for (let k = 1; k <= own.length; k++) { if (J(own.slice(0, k)) !== a) continue; if (k === own.length) return true;
          const rest = own.slice(k), w = rest[0], tail = J(rest), num = /^\d/.test(w); if (LEX.test(a) && num && /LEXUS/.test(String(br || ""))) return true; if (a === "RANGEROVER" && !/^(?:[PD]\d{3}|VOGUE|LWB|HSE|PHEV|PLUG)/.test(tail)) return false;
          if (OTHER.test(w) || MAKES.test(tail) || /^[A-Z]$/.test(w) && !/^\d/.test(rest[1] || "") || a.length < 2 && !/^[A-Z]{4,}$/.test(w) || /^\d$/.test(w) && NUMBERED.test(a)) return false;
          return PT.test(tail) && !bare(tail) || tail === "PLUGIN" || ![...voc].some(v => v.length > a.length && v.startsWith(a) && (o.startsWith(v) || v.slice(a.length).startsWith(w))); }
        // the row's name is this car's with a generation code behind it; a code the list keeps apart as a model of its own ("GOLF GTI", "MOKKA X") is not one
        const me = bare(o); if (me.length > 2 && a.length > me.length && a.startsWith(me) && !NUMBERED.test(me)) { const t = bare(a).slice(me.length); return /^(?:[A-Z]{1,2}\d{1,2}[A-Z]?|[A-Z]{2}\d[A-Z]|[IV]{2,3}|DG|FL|DM|TL)$/.test(t) && !/^(CC|SW|GT|RS|ST|XL|EV)/.test(t); }
        return false; };
      // one name split by a comma ("RAV4,PLUG IN", "C5,AIRCROSS", "JEEP,GRAND ,CHEROKEE") is not the shorter model's
      const TWO = /^(TRANSIT|TOURNEO)\|(CUSTOM|CONNECT|COURIER)$|^C\d[A-Z]*\|(AIRCROSS|PICASSO|SPACETOURER|CACTUS)$|^(COROLLA|YARIS|ECLIPSE)\|CROSS$|^(RANGEROVER|DISCOVERY|BRONCO)\|SPORT$|^PRIUS\|PLUS$|^MUSTANG\|MACH|\|(ETRON|PLUGIN|BEV|EV|HEV|PHEV|HYBRID)$|^ETRON\|GT$|^GRAND\||^JEEP\|/;
      const whole = (r, ps) => ps.filter((x, i) => { const at = j => ps[j] ? J(front(ps[j])) : "", two = (p, q) => TWO.test(p + "|" + q) || /^(AVENSIS|COROLLA)\|VERSO$/.test(p + "|" + q) && !(recYear(r.BUILD_END_A) >= 2011); return !two(at(i), at(i + 1)) && !(i && two(at(i - 1), at(i))); });
      // the list files some models under another name than the register's. Each pair was proved by the per-car list, which holds cars of that very model in those recalls at
      // about their share of the road (tools/recall-share.mjs): the maker, the car's name, its type code where the name is not enough, the name in the list
      const ALSO = [[/סוזוקי/, /^(SX4[ -]*)?(S[ -]*CROSS|CROSSOVER)/, , /^(?:C[RE]OSSOVER|(?:SX4 )?S[ -]?CROSS)$/], [/מיצובישי/, /^ECLIPSE? CROSS/, , /^ECLIPSE$/], [/מיצובישי/, /^ASX/, , /^AXS$/], [/סובארו/, /^B4$/, , /^LEGACY$/],
        [/הונדה/, /^(HONDA )?CR-?V/, , /^CVR$/], [/הונדה/, /^TYPE\W*R$/, , /^CIVIC$/], [/סיטרואן/, /CACTUS/, , /^CACTUS$/], [/אופל/, /BERLINA$/, , /^ASTRA$/], [/איסוזו/, /^PICK\W*UP$/, /^T[FR]/, /^D[ -]?MAX$/],
        [/סקודה/, /^(SPACEBACK|S\.BACK)/, , /^RAPID$/], [/סקודה/, /^(CITIGO|ROOMSTER)/, , /FABIA.*RAPID.*YETI|YETI.*FABIA.*RAPID/], [/טויוטה/, /^D\/F +HILUX/, , /^HI-?LUX$/], [/ניסאן/, /^PICK\W*UP$/, /D22/, /^WIN+ER$/],
        [/ניסאן/, /^INFINIT[IY]( M| HYBRID)?$/, /Y51/, /^Q70$/], [/ניסאן/, /^INFINIT[IY]( M| HYBRID)?$/, /V37/, /^Q50$/], [/מרצדס/, /^\d{3} ?(CDI|BLUETEC)$/, /^90[1-7]/, /^SPRINTER$/], [/פיג/, /^308SW/, , /^308$/],
        [/רובר/, /^DEFEND/, , /^DEFENDER$/], [/אאודי/, /^(AUDI )?Q4/, , /^Q4$/], [/סיאט|קופרה/, /^CUPRA$/, /^KM/, /^(CUPRA )?FORMENTOR$/], [/סיאט|קופרה/, /^CUPRA$/, /^K[LU]/, /^LEON$/],
        [/סיאט|קופרה/, /^((SEAT )?CUPRA )?BORN|^CUPRA$/, /^K11/, /BORN$/], [/ג'אקו/, /^JAECOO ?7/, /^DB21/, /^DB21$/]];
      const also = ALSO.filter(([mk, nm, ty]) => mk.test(String(R.tozeret_nm || "")) && nm.test(String(R.kinuy_mishari || "").trim().toUpperCase()) && (!ty || ty.test(String(R.degem_nm || "").toUpperCase()))).map(a => a[3]);
      const cls = r => { const named = partsOf(r).map(tkR), ps = whole(r, named);   // what may be this car's looks at every name of the row
        if (plainSome && hvR(r)) return "no";
        // Volvo's list also names engines (T2 to T8, B3 to B6, D2 to D5): alone they stand for every model with that engine ("B3,B4,T4": the XC40 B4), and beside a model they are none
        // of their own, so "T5,T4,XC40,PHEV" is the plug-in XC40 and not the electric one
        if (/^VOLVO/i.test(sp(r.TOZAR_TEUR))) { const L = partsOf(r).map(p => J(tk(p))), eng = L.filter(p => /^[TBD][2-8]$/.test(p)), rest = L.filter(p => !eng.includes(p));
          if (eng.length && !rest.length) return eng.includes((String(R.kinuy_mishari || "").toUpperCase().match(/(?: |RECHARGE)([TBD][2-8])(?!\d)/) || [])[1]) ? "strict" : "no";
          if (eng.length && rest.length === 2 && rest.includes("PHEV") && sp(R.sug_delek_nm) === "חשמל") return "no"; }
        if (desig && desig(r)) return "strict";
        if (br && br.test(String(r.TOZAR_TEUR || "")) && (ps.some(lead) || also.some(re => re.test(String(r.DEGEM || "").toUpperCase()) || partsOf(r).some(p => re.test(p.toUpperCase()))))) return "strict";
        if (ps.some(p => names.some(n => J(p) === J(n))) || names.some(n => J(tk(r.DEGEM)) === J(n))) return "strict";
        if (ixN && /^BMW/i.test(String(r.TOZAR_TEUR || "").trim()) && ps.some(p => J(p) === "X" + ixN) && ps.some(p => /^I(X\d?|\d)$/.test(J(p)))) return "strict";
        if (named.some(p => names.some(n => sub(n, p)))) return "wider";      // the row names a longer model that contains this one ("COROLLA CROSS" for a COROLLA)
        if (named.some(p => names.some(n => sub(p, n)))) return "narrower";   // the row names a shorter model ("E-TRON" for an A3 SB E-TRON, "COROLLA" for a COROLLA HSD SDN)
        return "no"; };
      const descOf = r => E(r.TEUR_TAKALA) ? (E(r.SUG_TAKALA) ? "ריקול" : sp(r.SUG_TAKALA)) : toldR(recR(r.TEUR_TAKALA));
      const dgOf = r => { const t = sp(String(r.DEGEM || "").split(/\s*,\s*/).join(", ")), i = EYE3 ? t.indexOf("HIPOSHIT") : -1; return i < 0 ? t : t.slice(0, i) + "BEETLE" + t.slice(i + 8); };   // the Beetle, as an importer typed it
      const segs = s => s.note.split(" · ").map(sp);
      // the new look joins the note with commas, as the models' own list is: what is left once the build range and the importer are cut from its end is the
      // models, after the recall's type, which holds no comma
      const cutL = s => { const n = sp(s.note), a = n.search(/(?:^|, )ייצור /), b = (a < 0 ? n : n.slice(0, a)), i = b.search(/(?:^|, )יבואן: /); return {models: i < 0 ? b : b.slice(0, i), range: a < 0 ? "" : n.slice(a).replace(/^, /, "")}; };
      const namesL = (m, dg) => m === dg || m.endsWith(", " + dg) && !m.slice(0, -dg.length - 2).includes(",");
      // the shown entry: its text, the models it names and, when shown, its build range
      const rangeOf = r => sp(`ייצור ${E(r.BUILD_BEGIN_A) ? "" : fd(r.BUILD_BEGIN_A)} – ${E(r.BUILD_END_A) ? "" : fd(r.BUILD_END_A)}`);
      const fits1 = (s, r) => { if (LOOK) { const n = cutL(s); return sp(s.b) === descOf(r) && (E(r.DEGEM) || namesL(n.models, dgOf(r))) && (!n.range || n.range === rangeOf(r)); }
        const rs = segs(s).find(x => /^ייצור /.test(x)); return sp(s.b) === descOf(r) && (E(r.DEGEM) || segs(s).includes(dgOf(r))) && (!rs || rs === rangeOf(r)); };
      // a recall open on this plate is listed in its own card, with every batch of the same defect
      const openKeys = new Set(RECALL_LIST.filter(r => openIds.includes(String(r.RECALL_ID).trim())).map(recKey));
      const pool2 = shown.map(s => ({s, used: false}));
      const rows = RECALL_LIST.filter(r => !openIds.includes(String(r.RECALL_ID).trim()) && !openKeys.has(recKey(r))).map(r => ({r, k: cls(r), brand: !!(br && br.test(String(r.TOZAR_TEUR || "")))}));
      const cands = rows.filter(x => x.k !== "no" || (links && links[x.r.RECALL_ID] && links[x.r.RECALL_ID][lk]));
      // the deep audit's reader: the 30 that matter most (this production year first, then a near one, then the rest; the newest first in each),
      // each with whether the ministry's per-car list covers it, which decides whether a recall missing from the car's open rows is closed
      // only rows the page can read for this car: this maker's, the per-car list's links and the maker's catalogue file (its sister brands); another maker's
      // row of a similar name made false findings (deep audit 12/2026: a Range Rover "missing" other makers' recalls)
      if (DEEP_OUT) { const rank = x => { const f = fitsOf(x.r); return f.fits === true ? 0 : f.near || f.fits === null ? 1 : 2; };
        const inCat = X.catRec ? new Set([...(X.catRec.rows || []), ...(X.catRec.x || [])].map(r => String(r.RECALL_ID))) : null;
        const readable = x => x.brand || (links && links[x.r.RECALL_ID] && links[x.r.RECALL_ID][lk]) || (inCat && inCat.has(String(x.r.RECALL_ID)));
        DEEP_RECALLS.set(c.id, cands.filter(readable).sort((p, q) => rank(p) - rank(q) || N(q.r.RECALL_ID) - N(p.r.RECALL_ID)).slice(0, 30).map(x => { const f = fitsOf(x.r);
          return {cls: x.k, brand: x.brand, years: f.fits === true ? "this car's" : f.near ? "near" : f.fits === false ? "other" : "unknown",
            carList: {listed: "covers", fresh: "too new", absent: "missing, recent", nolist: "missing, old", "?": "unknown"}[reach(x.r)],
            ...Object.fromEntries(REC_F.map(k => [k, String(x.r[k] ?? "").trim()]))}; })); }
      // rows of this brand first, so a shared description is credited to the right maker
      for (const x of cands.sort((p, q) => (q.brand - p.brand) || (p.k === "strict" ? -1 : 1))) {
        const hit = pool2.find(p => !p.used && fits1(p.s, x.r));
        if (hit) { hit.used = true; hit.x = x; }
      }
      // one entry stands for every batch of a defect: a strict row of this brand is missing only when nothing of its defect and build range is shown
      const shownKeys = new Set(pool2.filter(p => p.used).map(p => recKey(p.x.r)));
      const catIds = X.catRec ? new Set([...(X.catRec.rows || []), ...(X.catRec.x || [])].map(r => String(r.RECALL_ID))) : null;
      // only a recall to check with the importer is listed; a car off the road lists them in its recalls tab, which it has only with an open recall
      const pendShown = !cancelled || P.head.tabs.includes("recalls");
      const miss = cands.filter(x => x.k === "strict" && x.brand && pendShown && expOf(x.r).card === "pend" && !pool2.some(p => p.x === x) && !shownKeys.has(recKey(x.r)));
      const lag = catIds ? miss.filter(x => !catIds.has(String(x.r.RECALL_ID))) : [];
      for (const x of lag) NOTES.push(`${c.id}: recall #${x.r.RECALL_ID} (${x.r.SHNAT_RECALL}) names this model but is not in the catalogue yet (it is rebuilt daily)`);
      const miss2 = miss.filter(x => !lag.includes(x));
      if (plainAll) { const hv = shown.filter(x => HV_BATT.test(x.b) && !RECALL_LIST.some(r => fits1(x, r) && links && links[r.RECALL_ID] && links[r.RECALL_ID][lk]));
        check(c, "recalls.hv_on_plain", !hv.length, hv.map(x => x.b.slice(0, 50)).join(" / ") || "(none)", "(no high-voltage battery recall on a plain petrol or diesel car)", `sug_delek_nm=${R.sug_delek_nm || ""} tech=${Ws.map(w => w.technologiat_hanaa_nm || "").join("|")}`); }
      if (br) check(c, "recalls.model_missing", !miss2.length, `${shown.length} rows shown`, miss2.map(x => `#${x.r.RECALL_ID} DEGEM="${x.r.DEGEM}" ${x.r.SHNAT_RECALL} "${descOf(x.r).slice(0, 40)}"`).join("; "), `car kinuy=${R.kinuy_mishari} degem_nm=${R.degem_nm} year=${y} brand=${br}`);
      else NOTES.push(`${c.id}: missing-row check skipped (no brand mapping for "${R.tozeret_nm}")`);
      // a shown row that names no part of this model: the catalogue's own rows (a sister brand, or a recall only the per-car list names) explain it
      const catRows = X.catRec ? [...(X.catRec.rows || []), ...(X.catRec.x || [])] : [];
      const extra = [];
      for (const p of pool2.filter(p => !p.used)) {
        const r = catRows.find(r => fits1(p.s, r));
        if (r && links && links[r.RECALL_ID] && links[r.RECALL_ID][lk]) { p.used = true; p.x = {r, k: "list", brand: true}; AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)} ${y}: shows #${r.RECALL_ID} "${descOf(r).slice(0, 40)}" because the per-car list holds cars of this model and year`); }
        else if (r) { p.used = true; p.x = {r, k: "catalogue", brand: true}; AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)} ${y}: shows catalogue row #${r.RECALL_ID} DEGEM="${r.DEGEM}" (${r.TOZAR_TEUR || ""}) that my name match does not take`); }
        else extra.push(p);
      }
      for (const p of pool2.filter(p => p.used && p.x.k !== "list" && p.x.k !== "catalogue")) {
        if (p.x.k !== "strict") AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)} (${R.degem_nm}) ${y}: shows ${p.x.k} row #${p.x.r.RECALL_ID} DEGEM="${p.x.r.DEGEM}" (${p.x.r.TOZAR_TEUR}) "${descOf(p.x.r).slice(0, 50)}" pill=${p.s.pill || "-"}`);
        if (!p.x.brand) AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)}: shows a row of another maker #${p.x.r.RECALL_ID} TOZAR_TEUR=${p.x.r.TOZAR_TEUR} DEGEM="${p.x.r.DEGEM}"`);
      }
      // the importer in a recall's note is that recall's own (any batch of the defect), and stands there only where it is not the car's; no name is printed
      if (pool2.some(p => p.used)) { const own = sp(spec("יבואן")), off = pool2.filter(p => p.used).filter(p => { const said = (sp(p.s.note).match(/(?:^|[,·] )יבואן: (.+?)(?=(?:,| ·) ייצור |$)/) || [])[1] || "";
          const of = [p.x.r, ...cands.map(x => x.r), ...catRows].filter(r => recKey(r) === recKey(p.x.r)).map(r => nameEq(endR(r.YEVUAN_TEUR))); return said ? nameEq(said) === nameEq(own) || !of.includes(nameEq(said)) : !of.some(x => !x || x === nameEq(own)); });
        check(c, "recalls.importer", !off.length, `${off.length} with another importer or none (names hidden)`, "(the recall's own importer, unless it is the car's)", off.map(p => "#" + p.x.r.RECALL_ID).join(" ")); }
      check(c, "recalls.model_extra", !extra.length, extra.map(p => `"${p.s.b.slice(0, 40)}" [${p.s.note.slice(0, 90)}]`).join("; "), "(only rows that name this model)", `car kinuy=${R.kinuy_mishari} degem_nm=${R.degem_nm}`);
      check(c, "recalls.model_count", (hist ? N(hist.count) : 0) === (hist ? hist.rlist.length : 0), hist ? hist.count : "", hist ? hist.rlist.length : 0, "");
      { const row = P.head.toTab.find(r => r.w === "ייתכן" && /ריקול/.test(r.t)), ban = (row ? row.t : P.head.banners.find(b => /^ייתכן שהרכב נכלל ב/.test(b))) || (line && line.state === "warn" ? line.title : ""), n = cancelled ? 0 : shown.filter(s => s.card === "pend").length;   // a car off the road: the tab only
        check(c, "recalls.pending_banner", !!ban === n > 0, ban.slice(0, 50) || "(no banner)", n ? `banner for ${n} recalls the per-car list cannot answer yet` : "(none)", "");
        const pn = shown.filter(s => s.card === "pend").length, texts = [ban, ...P.head.banners, ...Object.values(P.tabs).flatMap(t => t.cards.map(x => x.text)), line ? line.text : ""], said = [];
        for (const t of texts) { for (const m of t.matchAll(/משרד התחבורה פתח לדגם(?: ולשנת הייצור)? (?:(\d+) ריקולים|ריקול)(?: חדשים| חדש)?(?=\.| שעדיין)/g)) said.push(N(m[1] || 1));
          for (const m of t.matchAll(/(?:^|\D)(?:(\d+) ריקולים(?: חדשים)? לדגם(?: מהשנים האחרונות)? עשויים|ריקול(?: חדש)? לדגם(?: מהשנים האחרונות)? עשוי) לחול על הרכב/g)) said.push(N(m[1] || 1)); }
        const m0 = ban.match(/(?:(\d+) )?(ריקולים|ריקול)(?: חדשים?)?(?: לדגם)?$/); if (m0 && (m0[1] || m0[2] === "ריקול" || LOOK)) said.push(m0[1] ? N(m0[1]) : m0[2] === "ריקול" ? 1 : NaN); else if (m0) said.push(pn > 1 ? pn : NaN);
        if (said.length) check(c, "recalls.pending_count", said.every(k => k === pn), said.map(k => isNaN(k) ? "(several, no number)" : k).join(", "), pn, `${pn} listed`);
        // "new" is said of recalls the per-car list has not reached, all of them
        if (hz && ban && n) { const per = pool2.filter(p => p.used && p.s.card === "pend").map(p => [p.x.r, ...cands.map(x => x.r), ...catRows].filter(r => recKey(r) === recKey(p.x.r)).map(r => reach(r) === "fresh")), fresh = /חדש/.test(ban);
          if (per.length) check(c, "recalls.pending_new", fresh ? per.every(x => x.some(Boolean)) : per.some(x => x.some(f => !f)), ban.slice(0, 60), fresh ? "(each one newer than the per-car list)" : "(not all of them newer than the per-car list)", `${per.length} matched`); } }
      if (!hz) NOTES.push(`${c.id}: catalogue meta without the per-car list's reach: pills not checked`);
      else for (const p of pool2.filter(p => p.used)) {
        // the group's entry is the one that says the most about this car, so any row of the shown defect and build range may be the one behind it
        const grp = [...new Map([p.x.r, ...cands.map(x => x.r), ...catRows].filter(r => recKey(r) === recKey(p.x.r)).map(r => [String(r.RECALL_ID), r])).values()];
        const exps = grp.map(expOf), ok = exps.some(e => e.card === p.s.card && e.pill === p.s.pill && e.dim === p.s.dim);
        const e0 = exps[0];
        check(c, "recalls.model_fits", ok, `${p.s.card === "pend" ? "[check with importer] " : ""}${p.s.pill || "(no pill)"}${p.s.dim ? " (dim)" : ""}`, [...new Set(exps.map(e => `${e.card === "pend" ? "[check with importer] " : ""}${e.pill || "(no pill)"}${e.dim ? " (dim)" : ""}`))].join(" or "),
          `#${p.x.r.RECALL_ID} build ${p.x.r.BUILD_BEGIN_A || "?"}..${p.x.r.BUILD_END_A || "?"} year=${y} fits=${e0.f.fits}${e0.f.near ? " near" : ""}${e0.f.byList ? " by-list" : ""} reach=${e0.k} knownOpen=${knownOpen}`);
      }
      // the year each one was opened in
      { const L1 = pool2.filter(p => p.used), of = p => [p.x.r, ...cands.map(x => x.r), ...catRows].filter(r => recKey(r) === recKey(p.x.r)).map(r => sp(r.SHNAT_RECALL)), off = L1.filter(p => !of(p).some(t => p.s.time.includes(t)));
        if (L1.length) check(c, "recalls.row_year", !off.length, off.map(p => p.s.time || "(no year)").join(" / "), off.map(p => [...new Set(of(p))].join(" or ")).join(" / "), off.map(p => "#" + p.x.r.RECALL_ID).join(" ")); }
      // how many model recalls have no list of cars. The names of a recall's models are free text, so the number has a floor (rows that name this very model) and a
      // ceiling (every row whose names may mean it); and when the checks and the transfer check have to send to the importer, or may
      { const all = [...cands, ...catRows.filter(r => cls(r) !== "no").map(r => ({r, k: "catalogue", brand: true}))], sure = cands.filter(x => x.brand && (x.k === "strict" || fitsOf(x.r).byList)), wait = xs => new Set(xs.filter(x => fitsOf(x.r).fits !== false && ["fresh", "absent"].includes(reach(x.r))).map(x => recKey(x.r)));
        // of a defect's batches the page shows the one that says the most about this car (index.html recallGroups), so a batch with no list may stand behind one the list holds
        const rank = r => { const f = fitsOf(r), k = reach(r); return (f.fits === true ? 0 : f.near ? 3 : f.fits === null ? 6 : 9) + (k === "fresh" || k === "absent" ? 0 : k === "nolist" ? 1 : 2); };
        const behind = (x, ys) => ys.some(o => reach(o.r) !== "nolist" && recKey(o.r) === recKey(x.r) && rank(o.r) < rank(x.r));
        const cnt = (xs, ys, f) => { const w = wait(ys); return new Set(xs.filter(x => f(fitsOf(x.r).fits) && reach(x.r) === "nolist" && !w.has(recKey(x.r)) && !behind(x, ys)).map(x => recKey(x.r))).size; }, yr = f => f === true, any = f => f !== false, pendN = shown.filter(x => x.card === "pend").length;
        // recalls the page ties to this car by a name I cannot read ("CLIORS4" for a CLIO): it counts them and lists none, so up to ten of them are not a wrong number
        // (tools/recall-ceiling.mjs asks both about every model year: one or two on 0.5% of the cars on the road, nine at the most)
        const odd = []; if (PAGE_NAMES && X.catMeta) try { const have = new Set(all.map(x => String(x.r.RECALL_ID))), ids = new Set(Ws.flatMap(w => PAGE_NAMES.matchModelRecalls(catRows, R, PAGE_NAMES.brandModels(X.catMeta, R), W0.length ? w : null)).map(r => String(r.RECALL_ID)));
          for (const r of catRows) if (ids.has(String(r.RECALL_ID)) && !have.has(String(r.RECALL_ID))) odd.push({r, k: "page", brand: true}); } catch (e) { NOTES.push(`${c.id}: the page's recall names could not be asked: ${String(e.message).slice(0, 80)}`); }
        const more = f => Math.min(10, cnt(odd, [], f)), known = [...all, ...odd];
        recRow = !hz ? {must: pendN > 0, may: true} : {must: pendN > 0 || cnt(sure, known, yr) > 0, may: pendN > 0 || cnt(all, [], yr) + more(yr) > 0};
        const T = Object.values(P.tabs).map(t => t.text).join(" ") + " " + (line ? line.text : ""), L1 = Object.values(P.tabs).flatMap(t => t.cards).flatMap(x => [...x.items, ...x.xfer.flatMap(b => b.rows.map(r => r.t))]);   // the second sentence begins with its number: read line by line, a date before it would run into it
        const said = [...[...T.matchAll(/(?:ריקול אחד|(\d+) ריקולים) משנים קודמות/g)].map(m => [N(m[1] || 1), any]), ...L1.map(t => t.match(/^(?:(\d+) ריקולים|ריקול) לדגם ולשנת הייצור, לא ידוע אם הרכב נכלל/)).filter(Boolean).map(m => [N(m[1] || 1), yr])];
        if (hz && knownOpen && !cancelled) { const must = cnt(sure, known, any), on = said.some(([, f]) => f === any); check(c, "recalls.nolist_said", on || !must, on ? "said" : "(not said)", must ? `${must} model recalls with no list of cars` : "(either)", ""); }
        // what the buyer is told to ask: one recall or one of several, and how this maker's recall is looked up (by the plate, by a Tesla's chassis number, or with the importer where
        // there is no page for one car). The button beside it copies what that page takes
        if (EYE2 && hz && knownOpen && !cancelled && P.tabs.buy) { const q = P.tabs.buy.text.match(/האם הרכב נכלל (באחד הריקולים|בריקול)(?: החדשים| החדש)? לדגם(?:, ואם כן, האם תוקן)?\? אפשר לבדוק ([^.]*)\./), mk = String(R.tozeret_nm || ""), vin = /טסלה/.test(mk);
          const unl = L1.map(t => t.match(/^(?:(\d+) ריקולים|ריקול) לדגם ולשנת הייצור, לא ידוע אם הרכב נכלל/)).filter(Boolean).map(m => N(m[1] || 1))[0] || 0, n = pendN || unl, site = T.includes(LOOK ? "בדיקה באתר " : "בדיקת ריקולים וקמפיינים באתר"), gov = T.includes("חיפוש במאגר הריקולים של משרד התחבורה");
          const byPlate = !vin && !/זיקר/.test(mk) && !gov, where = vin ? "באתר היבואן לפי מספר השלדה" : byPlate ? "באתר היבואן לפי מספר הרישוי" : "מול היבואן", cp = (T.match(/מספר (השלדה|הרישוי) יועתק/) || [])[1] || "";
          if (LOOK) { const A = P.tabs.buy.asks, m1 = A.map(t => t.match(/^הרכב נכלל (באחד הריקולים|בריקול) לדגם\? אם כן, הוא תוקן אצל היבואן\?$/)).find(Boolean), op = A.includes("הריקול הפתוח על הרכב תוקן? אפשר לקבל אישור תיקון מהיבואן?");
            const got = [op && "the open one", m1 && m1[1]].filter(Boolean).join(" + ") || "(no question)", ex = openIds.length ? "the open one" : n ? n > 1 ? "באחד הריקולים" : "בריקול" : "(no question)"; if (n || openIds.length || got !== ex) check(c, "recalls.ask", got === ex, got, ex, `open=${openIds.length} pending=${pendN} of the year with no list=${unl}`); }
          else if (n || q) check(c, "recalls.ask", !!n && !!q && (q[1] === "באחד הריקולים") === n > 1 && sp(q[2]) === where, q ? `${q[1]}, ${q[2]}` : "(no question)", n ? `${n > 1 ? "באחד הריקולים" : "בריקול"}, ${where}` : "(no question)", `pending=${pendN} of the year with no list=${unl}`);
          if (EYE3 && site) check(c, "recalls.site_note", T.includes("באתר הזה מופיעות גם קריאות שירות") && !T.includes("באתר היבואן מופיעות גם"), T.includes("באתר היבואן מופיעות גם") ? "the importer's site" : T.includes("באתר הזה מופיעות גם") ? "this site" : "(no note)", "this site: a car may have come through another company", "");
          if (site || gov) check(c, "recalls.copy_said", vin ? cp !== "הרישוי" : cp === (byPlate ? "הרישוי" : ""), cp || "(nothing copied)", vin ? "השלדה, or nothing" : byPlate ? "הרישוי" : "(nothing copied)", gov ? "the ministry's register" : "the importer's page");
          // and what the button really puts on the clipboard, with the words that say so (no number is written here)
          { const what = [...(P.head.imps || []), ...Object.values(P.tabs).flatMap(t => t.imps || [])].map(([v, l]) => !v ? "nothing" : `${/^\d+$/.test(v) && N(v) === N(c.plate) ? "the plate" : v.trim().toUpperCase() === vinOf(R) ? "the chassis number" : "something else"}, called ${l.replace("מספר ", "")}`), vn = vin && vinOf(R), ex = vn ? "the chassis number, called השלדה" : byPlate ? "the plate, called הרישוי" : "nothing";
            if (what.length) check(c, "recalls.copy_what", what.every(w => w === ex || vin && w === "nothing"), [...new Set(what)].join(" / "), ex, ""); } }
        // and what they are about: each kind of fault with its years is a recall of this maker with no car in the list, and none that surely may include the car is left out
        if (EYE && hz && said.length) { const full = sp((line ? line.text : "") + " " + (P.tabs.recalls ? P.tabs.recalls.text : "")), W = {"חשמל אליקטרוניקה ומיזוג": "חשמל, אלקטרוניקה ומיזוג", "מרכב ושילדה": "מרכב ושלדה"}, of = r => { const k = sp(r.SUG_TAKALA || ""), y = String(r.SHNAT_RECALL ?? "").trim(); return !k || k === "אחר" ? null : `${W[k] || k}|${y}`; };
          const seg = [...full.matchAll(/משנים קודמות(?:: לא ידוע אם הרכב נכלל ?| עשוי(?:ים)? לחול על שנת הייצור: |, לשנ(?:ת|ות) ייצור סמוכ(?:ה|ות), עשוי(?:ים)? לחול גם על הרכב: )(.+?)\. (?:הריקול(?:ים)? (?:עשוי|הוא|הם)|אף רכב|ברשימת הרכבים)/g)].map(m => m[1]), told = seg.flatMap(t => [...t.matchAll(/(?:^|\), )(.+?) \(((?:19|20)\d\d(?:, (?:19|20)\d\d)*)(?=\))/g)].flatMap(m => m[2].split(", ").map(y => `${m[1]}|${y}`)));
          const okS = new Set([...known.map(x => x.r), ...catRows].filter(r => reach(r) === "nolist").map(of).filter(Boolean)), odd1 = told.filter(t => Object.values(W).concat(["כריות אוויר", "מנוע ומערכותיו", "בלמים", "היגוי ומתלים", "מערכת הדלק", "חגורות בטיחות", "מערכת העברת כוח", "אביזרים", "מערכת הפליטה", "מערכת הבטיחות", "מערכת יציבות"]).includes(t.split("|")[0]) && !okS.has(t));
          const own1 = cnt(sure, known, yr), must1 = new Map();   // two batches of one defect are one recall, told with the year of one of them
          if (own1 && seg.length) for (const x of sure) if (fitsOf(x.r).fits === true && reach(x.r) === "nolist" && !wait(known).has(recKey(x.r)) && !behind(x, known)) must1.set(recKey(x.r), [...(must1.get(recKey(x.r)) || []), of(x.r)]);
          const lost1 = [...must1.values()].filter(g => g.every(t => t && !told.includes(t))).map(g => g[0]);
          check(c, "recalls.nolist_faults", seg.length > 0 && !odd1.length && !lost1.length, seg.join(" / ").slice(0, 140) || "(not said)", odd1.length ? `not ${odd1.join(", ")}` : lost1.length ? `also ${lost1.join(", ")}` : "the kind of fault and the year of each", ""); }
        // "of the production year" is said when one of them may be of it, and when all are of the year beside it that is what is said, one for one and several for several
        if (EYE3 && hz && said.some(([, f]) => f === any)) { const full = sp((line ? line.text : "") + " " + (P.tabs.recalls ? P.tabs.recalls.text : "")), nr = [...full.matchAll(/(?:הוא לשנת ייצור סמוכה, ועשוי|הם לשנות ייצור סמוכות, ועשויים|, לשנת ייצור סמוכה, עשוי|, לשנות ייצור סמוכות, עשויים) לחול גם על הרכב/g)].length, yr1 = [...full.matchAll(/עשוי(?:ים)? לחול על שנת הייצור/g)].length;
          const L = [...known.map(x => x.r), ...catRows].filter(r => reach(r) === "nolist" && fitsOf(r).fits !== false), ofYear = L.some(r => fitsOf(r).fits === true || !fitsOf(r).near), must = cnt(sure, known, yr) > 0, many = said.filter(([, f]) => f === any).some(([n]) => n > 1);
          check(c, "recalls.nolist_year", nr > 0 !== yr1 > 0 && (nr ? !must && L.length > 0 && /לשנות ייצור סמוכות/.test(full) === many : ofYear), nr && yr1 ? "both" : nr ? `of a neighbouring year${/לשנות/.test(full) ? "s" : ""}` : yr1 ? "of the production year" : "(neither)", must ? "of the production year" : ofYear ? "(either)" : "of a neighbouring year", ""); }
        // the page lists a recall whose name I could not read as this car's: there may be more of them, so the number has no ceiling here
        const blind = pool2.some(p => p.used && p.x.k === "catalogue"), top = f => blind ? Infinity : cnt(all, [], f) + more(f);
        if (said.some(([n, f]) => n > cnt(all, [], f)) && !blind && more(any)) AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)} ${y}: counts ${odd.filter(x => reach(x.r) === "nolist").slice(0, 4).map(x => `#${x.r.RECALL_ID} DEGEM="${x.r.DEGEM}"`).join(", ")} that my name match does not take`);
        // the calm row counts the recalls of the production year itself when there are any, else those that may be of it, so the page says one number everywhere
        // (25.12.2026: a 2020 Corolla read 3 in the checked line and 2 in the buy tab)
        const inR = (n, f) => n >= cnt(sure, known, f) && n <= top(f), fine = (n, f) => f === yr ? inR(n, yr) : (top(yr) > 0 && inR(n, yr)) || (!cnt(sure, known, yr) && inR(n, any));
        if (hz && said.length) check(c, "recalls.nolist_count", said.every(([n, f]) => fine(n, f)), said.map(([n]) => n).join(", "), said.map(([, f]) => `${cnt(sure, known, yr) || f === yr ? cnt(sure, known, yr) : cnt(sure, known, any)} ${blind ? "or more" : "to " + top(f === yr || cnt(sure, known, yr) ? yr : any)}`).join(", "), "");
        if (hz && said.length > 1) check(c, "recalls.nolist_one", new Set(said.map(([n]) => n)).size === 1, said.map(([n]) => n).join(", "), "one number in the checked line, the recalls tab, the buy tab and the transfer check", ""); }
      // 12.11 (full review F3; deep audit 2.11 c004 c016 c065, c031 c062, c003 c027 c063): recall lines that contradict the rows (SOFT until 22.11)
      { const ymN = x => { const m = String(x || "").match(/((?:19|20)\d{2})-(\d{1,2})/); return m ? +m[1] * 12 + +m[2] - 1 : null; };
        const road = ymN(R.moed_aliya_lakvish);
        for (const p of pool2.filter(p => p.used && p.s.card === "pend")) {
          const grp = [...new Map([p.x.r, ...cands.map(x => x.r), ...catRows].filter(r => recKey(r) === recKey(p.x.r)).map(r => [String(r.RECALL_ID), r])).values()];
          // (a) every batch of the defect was built from a month after the car went on the road
          if (road !== null) { const late = grp.every(r => { const b = ymN(r.BUILD_BEGIN_A); return b !== null && (b > road || b === road && lateBuild(r)); });
            check(c, "recalls.pending_after_road", !late, `[check with importer] #${p.x.r.RECALL_ID}`, "(not pending: built after the car went on the road)", `build from ${p.x.r.BUILD_BEGIN_A || "?"}, on the road ${R.moed_aliya_lakvish || "?"}`); }
          // (c) the per-car list covers every batch of the defect and does not hold this plate open: closed or not this car, not pending
          if (hz && knownOpen) check(c, "recalls.pending_listed", !grp.every(r => reach(r) === "listed"), `[check with importer] #${p.x.r.RECALL_ID}`, "(not pending: the per-car list covers it)", grp.map(r => `#${r.RECALL_ID} ${reach(r)}`).join(" "));
        }
        // (b) "checked" with a tick while a recall of this model and year has no per-car list to answer for this plate
        if (hz && knownOpen && line && !cancelled) { const open = cands.filter(x => x.brand && (x.k === "strict" || fitsOf(x.r).byList) && fitsOf(x.r).fits === true && ["nolist", "absent"].includes(reach(x.r)));
          check(c, "recalls.checked_unlisted", !(open.length && /^נבדק/.test(line.title)), line.title.slice(0, 50), open.length ? "the amber line: a recall of this year the per-car list cannot answer" : "(either)", open.slice(0, 4).map(x => `#${x.r.RECALL_ID} ${reach(x.r)} build ${x.r.BUILD_BEGIN_A || "?"}..${x.r.BUILD_END_A || "?"}`).join("; "));
          // 24.12: and the other way: the amber line stands on a recall of this production year with no car in the list. Which one it is the page does not say, and its
          // name rule knows families mine does not (a Caravelle takes a Transporter's recall): only a year with no such recall of the maker at all is an error
          if (line.state === "unlisted") { const nol = r => fitsOf(r).fits === true && reach(r) === "nolist", mine = cands.map(x => x.r).filter(nol), any = mine.length ? mine : catRows.filter(nol);
            check(c, "recalls.unlisted_true", any.length > 0, `${line.title.slice(0, 50)} [unlisted]`, any.length ? "(a recall of the year with no car in the list)" : "(no amber line: the maker has no such recall)", `year=${y}`);
            if (!mine.length) AMBIG.push(`${c.id} ${sp(R.kinuy_mishari)} (${R.degem_nm}) ${y}: the amber line stands on a recall my name match does not take`); } }
        // (d) the buy tab says the same as the amber line: a row in its checks card and a flag in the buyer card, never a lone tick or "no red flags"
        // (deep audit 12/2026: a 2016 Corolla's airbag recall of 2021 with no car list). A defect with a batch still pending is the pending row's
        if (hz && knownOpen && !cancelled) {
          const pendKey = new Set(cands.filter(x => fitsOf(x.r).fits === true && ["fresh", "absent"].includes(reach(x.r))).map(x => recKey(x.r)));
          const unl = cands.filter(x => x.brand && (x.k === "strict" || fitsOf(x.r).byList) && fitsOf(x.r).fits === true && reach(x.r) === "nolist" && !pendKey.has(recKey(x.r)));
          if (unl.length) { const ck = cardOf(P, "buy", /^מה נבדק/), items = ck ? ck.items : [], buyT = (P.tabs.buy || {}).text || "", ev = unl.slice(0, 4).map(x => `#${x.r.RECALL_ID} (${x.r.SHNAT_RECALL}) build ${x.r.BUILD_BEGIN_A || "?"}..${x.r.BUILD_END_A || "?"}`).join("; ");
            if (ck) check(c, "recalls.checks_unlisted", items.some(t => /לא ידוע אם הרכב נכלל|בלי רשימת רכבים/.test(t)), items.filter(t => /ריקול/.test(t)).join(" | ").slice(0, 120) || "(no recall row)", "a row: a recall of the production year with which no car stands in the per-car list", ev);
            const calmB = /לא עלו דגלים אדומים|לא עלה דבר לברר/.test(buyT); if (buyT && (!FX || calmB)) check(c, "recalls.buyer_unlisted", !calmB, calmB ? "לא עלו דגלים אדומים בנתונים" : "(flags listed)", "a flag: a recall of the production year with which no car stands in the per-car list", ev); } } }
    } }
  // settlements: never for a personal import or a car off the road; the banner, the card and the checklist must agree
  { const card = cardOf(P, "recalls", /הסדר פשרה/), list = card ? card.stl : [];
    const ban = P.head.banners.find(b => /הסדר|פסקי? דין/.test(b)) || "", bn = ban ? (/ייתכן שמגיעה הטבה|^הטבה (?:מהסדר|לפי)/.test(ban) ? 1 : N((ban.match(/(\d+) הטבות/) || [])[1])) : 0;
    check(c, "settlements.consistent", bn === list.length, ban.slice(0, 50) || "(no banner)", list.length, "");
    // the recalls tab only with an open recall or a settlement; otherwise the "checked" line, unless the ministry's recall list did not answer the app
    const hasTab = P.head.tabs.includes("recalls"), known = !P.head.msgs.some(t => /מידע על ריקולים לא זמין/.test(t)), wantTab = (known && openIds.length > 0) || bn > 0;
    check(c, "recalls.tab_shown", hasTab === wantTab, hasTab ? "tab" : "(no tab)", wantTab ? "tab (open recall or settlement)" : "(no tab)", `open=${openIds.length} settlement banners=${bn}`);
    // (the new look has the line beside a settlement too; a recall that may include the car is there a row of its own, which leads to the tab)
    const ln = P.head.line, rowUp = P.head.toTab.some(x => /ריקול/.test(x.t) && /לדגם$/.test(x.t)), wantLine = !cancelled && known && (LOOK ? !openIds.length && !(hasTab && rowUp) : !hasTab);
    check(c, "recalls.check_line", !!ln === wantLine, ln ? ln.title.slice(0, 50) : "(no line)", wantLine ? "the checked line" : "(no line)", "");
    // (one unlisted recall or more: by the row inside the line, whose number is held against the register above)
    if (LOOK && ln) { const got = !!P.raw && P.raw.stl.to.length > 0, st = ln.state, [b, sub, w] = ln.said, nP = ln.rlist.length, pT = nP === 1 ? /^ריקול(?: חדש)? לדגם$/ : new RegExp(`^${nP} ריקולים(?: חדשים)? לדגם$`), oneUnl = ln.rows.some(r => r.startsWith("info: ריקול אחד משנים קודמות"));
      const ex = {warn: [pT, "כדאי לבדוק באתר היבואן", "ייתכן"], unlisted: [oneUnl ? "ריקול לדגם" : "ריקולים לדגם", UNL_SUB, "לברר"], cached: ["לא היה ריקול פתוח", /^בבדיקה מ-\d\d\/\d\d\/\d{4}$/, "לא עדכני"],
        ok: ["אין ריקול פתוח", got && !imp && !list.length ? "וגם לא הסדר פשרה מוכר" : "ברשימה לפי מספר רישוי", "נבדק"]}[st] || (/^(?:partial|thin)$/.test(st) ? ["אין ריקול פתוח", "ברשימה לפי מספר רישוי", "חלקי"] : ["", "", ""]);
      check(c, "recalls.line_title", [b, sub, w].every((x, i) => ex[i] instanceof RegExp ? ex[i].test(x) : x === ex[i]), `${b} / ${sub} / ${w}`, ex.map(x => x instanceof RegExp ? String(x).slice(1, -1) : x).join(" / "), st); }
    // "checked" is a claim that every check ran on a live answer: never with a part that did not load
    if (ln) check(c, "recalls.line_honest", !(/^נבדק/.test(ln.title) && /לא נטענה/.test(ln.text)), ln.title.slice(0, 50), "(not \"נבדק\" while a list did not load)", ln.state || "");
    // where the per-car list is the only recall check, the line and the checks say what that list showed, never "נבדק" (index.html recallThin,
    // 28.10): a vehicle with no model code (its model's recalls are never read) and a personal import (not always in the importer's recall)
    if (!X.errs.import && !P.head.errs.includes("import")) { const noModel = E(R.tozeret_cd) || E(R.degem_cd), thin = noModel || imp, why = [noModel && "no model code", imp && "personal import"].filter(Boolean).join(", ") || "model code, official import";
      const TH = "אין ריקול פתוח ברשימה לפי מספר רישוי", say = (a, b) => [a && "model recalls not checked", b && "an import not always listed"].filter(Boolean).join(", ") || "(neither row)";
      if (ln && ln.state !== "cached") {
        // (the amber line on a recall of the year with no car list is said of any car, an import too: recalls.checked_unlisted looks at it)
        if (!/^(warn|unlisted)$/.test(ln.state)) check(c, "recalls.thin_line", thin ? ln.title === TH && /^(thin|partial)$/.test(ln.state) : ln.state !== "thin", `${ln.title.slice(0, 50)} [${ln.state}]`, thin ? TH : "(not the per-car list's line)", why);
        const sh = say(ln.text.includes("ריקולים לדגם לא נבדקו"), ln.text.includes("ריקול ביבוא אישי לא תמיד מופיע ברשימה")), ex = say(noModel, imp);
        check(c, "recalls.thin_rows", sh === ex, sh, ex, why); }
      if (ln) { const sv = ln.state === "cached", LOST = "info: רשימת הריקולים לדגם לא נטענה כרגע", sh = ln.rows.filter(t => t !== LOST && !/^info: (?:ריקול אחד|\d+ ריקולים) משנים קודמות: לא ידוע אם הרכב נכלל$/.test(t)).map(t => sv ? t.replace(/\d\d\/\d\d\/\d{4}/, "D") : t);
        const ex = [sv ? "info: בבדיקה מ-D לא היה ריקול פתוח לרכב הזה" : ln.title === TH && sh[0] === "ok: " ? "ok: " : `ok: ${TH}`, !sv && noModel && "info: ריקולים לדגם לא נבדקו", !sv && imp && "info: ריקול ביבוא אישי לא תמיד מופיע ברשימה",
          imp ? "info: לא נבדק מול הסדרי פשרה" : LOOK && list.length ? `info: ייתכן ${list.length === 1 ? "שמגיעה" : "שמגיעות"} ${stlSay(list, ((P.raw || {}).stl || {}).all)}` : P.raw && P.raw.stl.to.length ? "ok: לא נמצא הסדר פשרה מוכר לדגם ולשנתון" : "info: רשימת הסדרי הפשרה לא נטענה כרגע"].filter(Boolean);
        check(c, "recalls.line_rows", sh.join(" | ") === ex.join(" | ") && (sv || ln.rows.includes(LOST) === (ln.state === "partial")), sh.join(" | ") + (ln.rows.includes(LOST) ? " | " + LOST : ""), ex.join(" | ") + (ln.state === "partial" ? " | " + LOST : ""), `${why} [${ln.state}]`); }
      const row = ((cardOf(P, "buy", /^מה נבדק/) || {items: []}).items.find(t => /^לא נמצא ריקול פתוח/.test(t)));
      const wantRow = thin || LOOK ? "לא נמצא ריקול פתוח ברשימה לפי מספר רישוי" : "לא נמצא ריקול פתוח";
      if (row) check(c, "recalls.thin_check", row === wantRow, row, wantRow, why); }
    if (P.tabs.recalls) { const rc = cardOf(P, "recalls", /^(?:בדקנו גם|מה נבדק)/), got = !!P.raw && P.raw.stl.to.length > 0, sh = rc ? rc.items.filter(t => !/משנים קודמות(?:, ל[^,]*,)? עשוי/.test(t)).map(t => t.split(". ")[0]).join(" | ") : "(no card)";
      const ex = [known && !openIds.length && "אין ריקול פתוח במאגר משרד התחבורה", !cancelled && (imp ? "הרכב יובא ביבוא אישי, ולכן לא נבדק מול הסדרי הפשרה" : list.length ? "" : got ? "לא נמצא הסדר פשרה מוכר לדגם ולשנתון" : "רשימת הסדרי הפשרה לא נטענה כרגע")].filter(Boolean).join(" | ");
      if (P.raw) check(c, "recalls.also_checked", sh === ex, sh || "(no rows)", ex || "(no rows)", ""); }
    if (card) { const m = card.text.match(/(?:(\d+) הסדרי פשרה עשויים|הסדר פשרה אחד עשוי) לחול/); if (LOOK) { const w = stlSay(list, ((P.raw || {}).stl || {}).all); check(c, "settlements.list_said", ban.startsWith(w), ban.slice(0, 60) || "(not said)", w, `${list.length} settlements`); }
      else if (m) check(c, "settlements.list_said", N(m[1] || 1) === list.length, m[0], `${list.length} settlements`, ""); }
    // (two deals can carry one title, one approved and one that waits, as the evaporator of the VW group: each row is known by its terms, 28.12.2026)
    if (EYE2 && P.raw && P.raw.stl.all && P.tabs.buy && !cancelled) { const own = t => { const xs = P.raw.stl.all.filter(x => t.startsWith(sp(x.t))); return xs.find(x => t.includes(sp(x.b)) && t.includes(sp(x.cond))) || xs[0] || {}; }, okN = card ? card.stlx.filter(t => own(t).st === "ok").length : 0, on = P.tabs.buy.text.includes("ייתכן שהדגם נכלל בהסדר פשרה מול היבואן. שאלו את המוכר אם קיבל הודעה או טיפול במסגרתו.");
      if (LOOK) { const q = P.tabs.buy.asks.map(t => t.match(/^קיבלת הודעה או טיפול במסגרת (הסדר פשרה|פסק דין) מול היבואן\?$/)).filter(Boolean).map(m => m[1]).join(" + ") || "(not asked)", ex = !okN ? "(not asked)" : list.every(t => byCourt(t, P.raw.stl.all)) ? "פסק דין" : "הסדר פשרה"; check(c, "settlements.question", q === ex, q, ex, `${list.length} shown, ${okN} approved`); }
      else check(c, "settlements.question", on === okN > 0, on ? "asked" : "(not asked)", okN ? `asked: ${okN} approved` : "(not asked: none that a court approved)", `${list.length} shown`); }
    if (card && P.raw && P.raw.stl.all) { const off = card.stlx.map(t => { const xs = P.raw.stl.all.filter(x => t.startsWith(sp(x.t))); if (!xs.length) return `${t.slice(0, 50)}: not in the list`;
        const miss = x => { const by = BY && x.rule.by && toD(x.rule.by.d) >= td ? x.rule.by : null, end = toD(x.until), told = x.st === "ok" && !x.rule.est && !(DAY && (/המאוחר מ/.test(x.b) || end.getDate() === 1 || new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getDate() === 1)), late = ABT && !by && x.rule.by && x.rule.by.to && toD(x.rule.by.to) >= td ? x.rule.by : null, day = by ? toD(by.d) : late ? null : told ? end : null, left = day ? Math.round((day - td) / 864e5) : -1,
          open = ABT && !by && !late && x.st === "ok" && !!x.rule.est && /לא פורסם/.test(x.cond), about = ABT && !by && !late && !told && !open && x.st === "ok" && !/המאוחר מ|מתחיל(?:ה|ים) לבד/.test(x.b + " " + x.cond) && end >= td && Math.round((end - td) / 864e5) <= 60,
          soon = late ? `כדאי לפנות מיד: ${sp(late.t)} עד ${fd(late.to)} לכל המאוחר, לפי החישוב שלנו, וייתכן שהמועד כבר עבר.` : open ? "כדאי לפנות בהקדם: המועד האחרון לא פורסם." : about ? `כדאי לפנות בהקדם: לפי ההערכה שלנו, המועד האחרון הוא בערך ${STL_ABOUT(end)}.` : left < 0 || left > 60 ? "" : `כדאי לפנות בהקדם: ${by ? `${sp(by.t)} עד ${fd(by.d)} לפי החישוב שלנו` : `לפי המידע שלנו ההסדר מסתיים ב-${fd(x.until)}`}, ${daysLeft(left)}.`, word = x.st !== "ok" ? "ממתין לאישור" : !LOOK ? "אושר" : /^פסק דין/.test(x.cond) ? "פסק דין" : "ההסדר אושר";
          return [!t.includes(sp(x.b)) && "what it gives", !t.includes(sp(x.cond)) && "its terms", !t.slice(sp(x.t).length).trim().startsWith(word) && "approved or waiting", (soon ? !t.includes(soon) : /כדאי לפנות (?:בהקדם|מיד)/.test(t)) && `the day it ends (${(t.match(/כדאי לפנות (?:בהקדם|מיד)[^.]*\./) || ["not said"])[0]})`, /פחות ודאית/.test(t) !== x.low && "how sure the match is"].filter(Boolean); };
        const m = xs.map(miss).sort((a, b) => a.length - b.length)[0]; return m.length ? `${sp(xs[0].t).slice(0, 50)}: ${m.join(", ")}` : ""; }).filter(Boolean);
      check(c, "settlements.text", !off.length && card.stlx.length === list.length, off.join(" | ") || `${card.stlx.length} read`, "(as in the list)", ""); }
    // which deals the card shows, against the list's own rules (stlWant): never one whose time for this car has passed, and never one missing
    if (P.raw && P.raw.stl.all && P.raw.stl.all.length && !imp && !cancelled && !Object.keys(X.errs).length && P.head.lost.every(k => k === "catalog")) {
      const opts = [...new Set((Ws.length ? Ws : [{}]).map(w => N(firstPosE(R.nefach_manoa, w.nefah_manoa)) || 0))].map(cc => stlWant(P.raw.stl.all, R, cc, now)), shown = list.map(sp).sort().join(" | "), of = w => w.filter(x => !x.why).map(x => x.t).sort().join(" | ");
      const ok = opts.some(w => of(w) === shown), w0 = opts[0];
      check(c, "settlements.expected", ok, shown.slice(0, 300) || "(none)", of(w0).slice(0, 300) || "(none)", [...list.map(t => { const x = w0.filter(e => e.t === sp(t)); return x.length && x.every(e => e.why) ? `${x[0].id}: ${x[0].why}` : ""; }).filter(Boolean), ...w0.filter(x => !x.why && !list.map(sp).includes(x.t)).map(x => `${x.id}: not shown`)].join("; ") + ` road=${R.moed_aliya_lakvish || "?"}`); }
    // a list that did not load is said wherever the recalls are
    if (LOOK && !cancelled && known) { const gone = P.head.lost.includes("catalog"), said = /רשימת הריקולים לדגם לא נטענה כרגע/.test(`${(P.tabs.recalls || {}).text || ""} ${ln ? ln.text : ""}`); check(c, "recalls.list_lost", said === gone, said ? "said" : "(not said)", gone ? "the model's recall list did not load" : "(it loaded)", ""); }
    if (imp || cancelled) check(c, "settlements.scope", !list.length && !bn, `${list.length} shown`, imp ? "(none: a personal import)" : "(none: off the road)", regs);
    if (imp && !cancelled) { const said = ((P.tabs.recalls || {}).text || "").includes("הרכב יובא ביבוא אישי, ולכן לא נבדק מול הסדרי הפשרה") || !!(P.head.line && P.head.line.text.includes("לא נבדק מול הסדרי פשרה"));
      check(c, "settlements.import_line", said, said ? "line shown" : "(none)", "הרכב יובא ביבוא אישי, ולכן לא נבדק מול הסדרי הפשרה", ""); }
    if (list.length) STLS.push(`${c.id} ${sp(R.tozeret_nm)} | ${sp(R.kinuy_mishari)} ${R.degem_nm || ""} | ${y} | ${R.tzeva_rechev || ""} | ${R.sug_delek_nm || ""} | cc=${R.nefach_manoa || ""} => ${list.join(" ; ")}`); }
  // a car off the road for good drives nowhere: no service to plan, no buying steps to point to, no papers to ask a seller for
  if (KINDS && cancelled) { const t = sp([FC.text, ...["overview", "buy"].flatMap(k => (P.tabs[k] || {cards: []}).cards).map(x => LOOK ? `${x.title} ${x.text}` : x.text)].join(" ")), off = [["טיפול תקופתי", "a service interval"], ["בשלב הראשון ברשימה", "the buying steps"], ["מבקשים אותו מהמוכר", "a paper to ask for"]].filter(([w]) => t.includes(w)).map(x => x[1]);
    check(c, "status.off_road_lines", !off.length, off.join(", ") || "(none)", "(no line for a car that drives)", regs); }
  // towing: the car's own model row decides, then a row of its year, then the same model name in another year; 0/0 from 2008 is "no towing
  // approved" unless the registration has a hook fitted; the registration's own limits when no model row has any
  // a trailer tows nothing: no towing card at all (deep audit 12/2026: "no hook fitted" read as a missing part on a trailer)
  if (isTrailerR(R)) { const tc = cardOf(P, "overview", /^כמה מותר לגרור$/); check(c, "tow.trailer", !tc, tc ? "(towing card shown)" : "(none)", "(no towing card for a trailer)", `kvutzat_sug_rechev=${R.kvutzat_sug_rechev || ""} tkina_EU=${R.tkina_EU || ""}`); }
  // nor is there anything on towing for a two-wheeler
  else if (KINDS && kindR(X, R) === "two-wheeler") { const tc = cardOf(P, "overview", /^כמה מותר לגרור$/); check(c, "tow.two_wheeler", !tc, tc ? "(towing card shown)" : "(none)", "(no towing card for a two-wheeler)", regs); }
  // so does a car off the road
  else if ((LOOK || KINDS) && cancelled) { const tc = cardOf(P, "overview", /^כמה מותר לגרור$/); check(c, "tow.cancelled", !tc, tc ? "(towing card shown)" : "(none)", "(no towing card for a car off the road)", regs); }
  else { const card = cardOf(P, "overview", /^כמה מותר לגרור$/) || {grid: [], notes: [], text: "", hook: "", ban: ""}, hk = hookOf(R), hooked = !!hk && !hk.none;
    const outcome = ranked => { const {towRow, zeroTow} = towOfR(ranked, R), tSrc = towRow || (hasTowR(R) ? R : null), ban = !tSrc && zeroTow && !hooked;
      const kg = k => tSrc && posV(tSrc[k]) ? N(tSrc[k]) : "—", year = tSrc && tSrc !== R && !E(tSrc.shnat_yitzur) && N(tSrc.shnat_yitzur) !== y ? String(tSrc.shnat_yitzur).trim() : "";
      return {shown: ban ? "ban" : tSrc ? `${kg("kosher_grira_im_blamim")}/${kg("kosher_grira_bli_blamim")}` : zeroTow ? "0/0 with a hook fitted" : "none", year}; };
    const outs = [outcome(rankR(MT, R)), outcome(rankR(MT, R, true))];
    const g = k => (card.grid.find(x => x.k === k) || {}).v || "";
    const shown = card.ban ? "ban" : card.grid.length ? `${dig(g("עם בלמים")) ? N(dig(g("עם בלמים"))) : "—"}/${dig(g("בלי בלמים")) ? N(dig(g("בלי בלמים"))) : "—"}`
      : /מותקן וו גרירה, והמאגר לא מראה/.test(card.text) ? "0/0 with a hook fitted" : /אין במאגר של משרד התחבורה נתוני גרירה/.test(card.text) ? "none" : "(card missing)";
    const yr = (card.notes.join(" ").match(/לפי נתוני הדגם משנת (\d{4})/) || [])[1] || "";
    check(c, "tow.limits", outs.some(o => o.shown === shown), shown, [...new Set(outs.map(o => o.shown))].join(" or "),
      `car ${R.sug_degem || ""} ${sp(R.kinuy_mishari)} ${y} ${R.ramat_gimur || ""}${hk ? ` hook "${hk.text}"` : ""}; model rows: ${MT.map(r => `${r.sug_degem || "?"}/${sp(r.kinuy_mishari)}/${r.shnat_yitzur}/${sp(r.ramat_gimur)}:${r.kosher_grira_im_blamim ?? ""}/${r.kosher_grira_bli_blamim ?? ""}`).join(", ").slice(0, 260)}`);
    if (FX) { const n = shown.split("/").find(x => /^\d+$/.test(x)), exV = shown === "ban" ? LOOK ? "0 ק״ג לפי נתוני הדגם" : "0 ק״ג" : shown === "none" ? "אין נתון" : shown.startsWith("0/0") ? "לא ברור" : n ? `${n} ק״ג` : "";
      check(c, "tow.row_value", sp(card.val).replace(/,/g, "") === exV, card.val || "(nothing)", exV, `inside: ${shown}`); }
    check(c, "tow.year_note", outs.some(o => o.year === yr), yr || "(no year note)", [...new Set(outs.map(o => o.year || "(no year note)"))].join(" or "), "");
    // the hook box (registration's own towing-hook field), not beside the 0/0 ban
    if (hk && shown !== "ban") check(c, "tow.hook", hk.none ? /^לא מותקן וו גרירה/.test(card.hook) : /^מותקן וו גרירה/.test(card.hook), card.hook, hk.none ? "לא מותקן וו גרירה" : "מותקן וו גרירה " + hk.text, `${hk.k}=${hk.text}`); }
  // specs and weights: the register's own value first where the app reads it first, else the model row's; 0 is no value
  { const kg = (lab, key, ownV, mf) => oneOf("specs." + key, spec(lab), Ws.map(w => mf ? firstPosE(ownV, w[mf]) : firstPosE(ownV)), numS, E(ownV) ? "" : `register value=${ownV}`);   // field names stay one word (site-data-truth.mjs reads them)
    // a total weight that is hardly more than the car's own (our specs file) is the empty weight written in its place: it is not told
    const fil = w => specRowMine(X, R, w) || {}, tot = w => { const t = firstPosE(R.mishkal_kolel, w.mishkal_kolel), z = fil(w), low = z.u > 0 ? z.u : z.e > 0 ? z.e + 280 : 0; return N(t) < low ? "" : t; };
    oneOf("specs.weight_total", spec("משקל כולל מותר"), Ws.map(tot), numS, E(R.mishkal_kolel) ? "" : `register value=${R.mishkal_kolel}`);
    if (!LOOK) { kg("משקל עצמי", "weight_own", R.mishkal_azmi, null); kg("כושר העמסה", "load", R.mishkal_mitan_harama, null); }
    else { const at = (lab, f) => oneOf("specs." + f[0], spec(lab), Ws.map(f[1]), f[2] || sp, "our file: " + ([...new Set(Ws.map(w => JSON.stringify(fil(w))))].join(" or ") || "(no row)")), num = k => [w => fil(w)[k] > 0 ? fil(w)[k] : "", numS];
      // the car's own weight where no register writes it, and what is left of the total beside it and a driver of 75 kg: told as about, for our file has the middle of a span of 50 kg
      at("משקל עצמי", ["weight_own", w => posV(R.mishkal_azmi) ? `${fmt(N(R.mishkal_azmi))} ק״ג` : fil(w).e > 0 ? `כ-${fmt(fil(w).e)} ק״ג` : ""]);
      at("כושר העמסה", ["load", w => { const p = fil(w).e > 0 ? (N(tot(w)) || 0) - fil(w).e - 75 : 0; return posV(R.mishkal_mitan_harama) ? `${fmt(N(R.mishkal_mitan_harama))} ק״ג` : p >= 200 ? `כ-${fmt(p)} ק״ג` : ""; }]);
      // a maker's 0-100 with its decimal, one that is reckoned to half a second and as about; never without the word that it is an estimate
      at("0-100 קמ״ש (הערכה)", ["accel", w => { const z = fil(w); return !(z.a > 0) ? "" : z.am ? `${z.a.toFixed(1)} שניות` : `כ-${Math.round(z.a * 2) / 2} שניות`; }]);
      for (const [lab, f, k] of [["מהירות מרבית", "top_speed", "v"], ["בוכנות", "cylinders", "z"], ["טווח חשמלי (WLTP)", "range", "r"], ["אורך", "length", "l"], ["רוחב, בלי מראות", "width", "w"], ["גובה", "height", "h"], ["מרחק בין הסרנים", "wheelbase", "b"]]) at(lab, [f, ...num(k)]); }
    for (const [k, lab, x] of [["front", "צמיג קדמי", pickE(R.zmig_kidmi, R.mida_zmig_kidmi)], ["rear", "צמיג אחורי", pickE(R.zmig_ahori, R.mida_zmig_ahori)]])
      check(c, "specs.tyre_" + k, sp(spec(lab)).toUpperCase() === tyreR(x || ""), spec(lab), tyreR(x || ""), E(x) || tyreR(x) === sp(x) ? "" : `typed "${sp(x)}"`);
    oneOf("specs.power", spec("כוח"), Ws.map(w => posV(w.koah_sus) ? w.koah_sus : posV(R.hespek) && N(R.hespek) >= 1 ? Math.round(N(R.hespek) * 10) / 10 : ""), numS, E(R.hespek) ? "" : `hespek=${R.hespek}`);
    { const pw = spec("כוח"); if (pw) check(c, "specs.power_unit", /כ״ס$/.test(sp(pw)), pw, "the unit: כ״ס", ""); }   // a motorcycle's own figure is horsepower too
    // the green index as it is; 999 is the register's ceiling, not a measurement
    oneOf("specs.green", spec("מדד ירוק"), Ws.map(w => E(w.madad_yarok) || N(w.madad_yarok) >= 999 ? "" : w.madad_yarok), numS, vals(Ws, "madad_yarok").join("|"));
    // the registers' two counts leave the driver out: 51 behind and none beside are 52 seats (793 of 840 public vehicles that have a model row say so)
    const seatsR = !EYE ? R.mispar_mekomot : (k => k ? k + 1 : "")([R.mispar_mekomot, R.mispar_mekomot_leyd_nahag].reduce((a, x) => a + (posV(x) ? N(x) : 0), 0));
    oneOf("specs.seats", spec("מושבים"), Ws.map(w => firstPosE(w.mispar_moshavim, seatsR)), numS, E(R.mispar_mekomot) ? "" : `mispar_mekomot=${R.mispar_mekomot} mispar_mekomot_leyd_nahag=${R.mispar_mekomot_leyd_nahag ?? ""}`);
    // a count of axles is a small number: the heavy and public registers write 204-6,000 there, a length (deep audit 12/2026: "226 סרנים")
    { const sr = spec("סרנים"), cnt = posV(R.sranim) && N(R.sranim) <= 10; check(c, "specs.axles", cnt ? dig(sr) === String(N(R.sranim)) : E(sr), sr, cnt ? R.sranim : "(not shown)", E(R.sranim) ? "" : `sranim=${R.sranim}`); }
    // the borrowed-row note: the model row on screen is not the car's own year, trim and type
    { const note = ((cardOf(P, "specs", /^הרכב$/) || {}).notes || []).some(t => /^נתוני הדגם במפרט לפי/.test(t)), expNotes = [...new Set(Ws.map(w => !!Object.keys(w).length && !ownRowR(w, R)))];
      check(c, "specs.borrowed_note", expNotes.includes(note), note ? "note shown" : "(none)", expNotes.map(b => b ? "note: model data of another year, trim or type" : "(none)").join(" or "),
        `car ${R.sug_degem || ""}/${R.shnat_yitzur || ""}/${sp(R.ramat_gimur)}; first model row ${W0.map(w => `${w.sug_degem || ""}/${w.shnat_yitzur || ""}/${sp(w.ramat_gimur)}`).join(" | ")}`); }
    // an active or inactive car shows the register's level, and 0 when it is empty on a car built from 2014 (index.html safetyLevel); in the other
    // registers the WLTP row of the car's own year and trim decides the same way, and without one the first positive level of the row or the model
    const lv0 = x => posV(x) ? String(N(x)) : N(R.shnat_yitzur) >= 2014 ? "0" : null, up = x => String(x ?? "").trim().toUpperCase(), sd0 = up(R.sug_degem);
    const Wt = (X.wltp || []).filter(r => (!sd0 || !(X.wltp || []).some(q => !E(q.sug_degem)) || up(r.sug_degem) === sd0) && N(r.shnat_yitzur) === N(R.shnat_yitzur) && up(r.ramat_gimur) === up(R.ramat_gimur));
    const sl = X.primary === "active" || X.primary === "inactive" ? [lv0(R.ramat_eivzur_betihuty)].filter(Boolean)
      : Wt.length ? [...new Set(Wt.map(r => lv0(r.ramat_eivzur_betihuty)))].filter(Boolean)
      : posV(R.ramat_eivzur_betihuty) ? [String(N(R.ramat_eivzur_betihuty))] : vals(W, "ramat_eivzur_betihuty", posV).map(x => String(N(x)));
    check(c, "specs.safety_level", sl.length ? sl.includes((spec("רמת אבזור בטיחותי").match(/^(\S+) מתוך/) || [])[1] || "") : E(spec("רמת אבזור בטיחותי")), spec("רמת אבזור בטיחותי"), sl.join(" / ") || "(not shown)", E(R.ramat_eivzur_betihuty) ? "" : `register=${R.ramat_eivzur_betihuty}`);
    { const T6 = "אבזור בטיחות מתקדם", on = ins.includes(T6), lv = (tell(T6).match(/רמת אבזור בטיחותי (\d) מתוך 8/) || [])[1] || "";
      check(c, "insight.safety_high", on ? N(lv) >= 6 && sl.includes(lv) : !sl.length || sl.some(x => N(x) < 6), on ? `${T6}: ${lv}` : "(none)", sl.map(x => N(x) >= 6 ? `${T6}: ${x}` : "(none)").join(" / ") || "(none)", "");
      const hd = (cardOf(P, "specs", /^בטיחות$/) || {}).count || ""; check(c, "specs.safety_head", sp(hd) === sp(spec("רמת אבזור בטיחותי")), hd || "(nothing)", spec("רמת אבזור בטיחותי") || "(nothing)", ""); }
    // the systems and the comfort equipment, each fitted or not by the model row's own flags (24.12.2026: nothing compared them). The systems stand only beside
    // a level that is that row's own: a car's own level with another year's or trim's row lists none, and neither does a row that marks none as fitted. An ABS the row
    // denies beside a stability control, which cannot work without one, is not told at all (index.html sysSaid, 28.12.2026)
    { const lists = (w, L) => Object.entries(L).filter(([k]) => !E(w[k]) && !(k === "abs_ind" && !posV(w[k]) && posV(w.bakarat_yatzivut_ind))).map(([k, t]) => { const n = N(w[k]), win = k === "mispar_halonot_hashmal"; return (win ? n > 0 : String(w[k]).trim() === "1") ? `+${t}${win && n > 1 ? ` (${n})` : ""}` : "-" + t; }).sort().join(", ");
      const has = re => ((cardOf(P, "specs", re) || {}).chk || []).slice().sort().join(", "), own = X.primary === "active" || X.primary === "inactive", diff = (a, b) => { const B = b.split(", "); return a.split(", ").filter(x => !B.includes(x)).join(", ") || "(nothing more)"; };
      const sysOf = w => { const same = N(w.shnat_yitzur) === N(R.shnat_yitzur) && up(w.ramat_gimur) === up(R.ramat_gimur), at = own ? !sl.length || ownRowR(w, R) : same || !posV(R.ramat_eivzur_betihuty) || ownRowR(w, R);
        return at && Object.keys(SYSTEMS_R).some(k => posV(w[k])) ? lists(w, SYSTEMS_R) : ""; };
      for (const [field, sh, exps] of [["specs.systems", has(/^בטיחות$/), Ws.map(sysOf)], ["specs.equipment", has(/^אבזור$/), Ws.map(w => lists(w, EQUIP_R))]])
        check(c, field, exps.includes(sh), sh ? "shown and not in the row: " + diff(sh, exps[0] || "") : "(no list)", exps[0] ? "in the row and not shown: " + diff(exps[0], sh) : "(no list)", `${exps.length} model row(s) the page may read`); }
    { const low = ins.includes("רמת בטיחות נמוכה");
      check(c, "insight.safety_low", !low, low ? "רמת בטיחות נמוכה" : "(none)", "(none: the level is in the safety card, never a warning)", ""); }
    const zt = ((cardOf(P, "specs", /^סביבה$/) || {}).text || "").match(/קבוצת זיהום (\S+) מתוך 15/);
    if (SAID && zt) { const n = (cardOf(P, "specs", /^סביבה$/) || {notes: []}).notes.some(t => /לפי הנוסחה של היום/.test(t)), old = new Date().getFullYear() - N(R.shnat_yitzur) >= 4;
      if (isN(R.shnat_yitzur)) check(c, "specs.pollution_note", n === old, n ? "the note on today's formula" : "(no note)", old ? "the note on today's formula" : "(no note: under 4 years old)", `shnat_yitzur=${R.shnat_yitzur}`); }
    oneOf("specs.pollution_group", zt ? zt[1] : "", Ws.map(w => firstPosE(R.kvutzat_zihum, w.kvutzat_zihum)), numS, E(R.kvutzat_zihum) ? "" : `register=${R.kvutzat_zihum}`);
    oneOf("specs.gearbox", spec("תיבת הילוכים"), Ws.map(w => E(w.automatic_ind) ? "" : String(w.automatic_ind).trim() === "1" ? "אוטומטית" : "ידנית"));
    oneOf("specs.mispar_dlatot", spec("דלתות"), Ws.map(w => Number(w.mispar_dlatot) > 0 ? w.mispar_dlatot : ""));   // 0 doors = no value, not shown
    oneOf("specs.merkav", spec("מרכב"), Ws.map(w => w.merkav));
    oneOf("specs.mispar_kariot_avir", spec("כריות אוויר"), Ws.map(w => firstPosE(w.mispar_kariot_avir)), numS);
    { const ev = t => t.includes("חשמל") && !t.includes("בנזין") && !t.includes("דיזל");
      oneOf("specs.co2", (spec("פליטת CO₂").match(/[\d.,]+/) || [""])[0], Ws.map(w => firstPosE(w.CO2_WLTP, w.kamut_CO2) ?? (ev(String(pickE(R.sug_delek_nm, w.delek_nm) || "")) && isN(w.CO2_WLTP) ? "0" : "")), numS); }
    // the consumption note names WLTP only for a WLTP figure (index.html costs c.wltp, 28.10): an older model's kamut_CO2 was measured before it
    { const n = (P.tabs.specs || {cards: []}).cards.flatMap(x => x.notes).find(t => /^(הערכה )?לפי נתון הפליטה (הרשמי )?של הדגם/.test(t)), exps = [...new Set(Ws.map(w => posV(w.CO2_WLTP)))];
      if (n) check(c, "specs.wltp_note", exps.includes(n.includes("(WLTP)")), n.slice(0, 60), exps.map(b => b ? "(WLTP)" : "(no WLTP: a figure measured before it)").join(" or "), `CO2_WLTP=${vals(Ws, "CO2_WLTP").join("|")} kamut_CO2=${vals(Ws, "kamut_CO2").join("|")}`);
      // and the number over the note, worked out a second time (12/2026): the model's official grams into litres (23.2 g/km a petrol litre per 100 km, 26.4 a
      // diesel one), an electric car by its total weight, nothing for a plug-in. The older figure is measured by an easier test and reads 16.5% low: where the
      // note says it was brought to today's scale ("מותאם לשיטת המדידה") it is 24 g more, for a diesel a quarter more, up to model year 2021; without the words, as it is
      { const co = spec("צריכה (הערכה)"), nt = (P.tabs.specs || {cards: []}).cards.flatMap(x => x.notes).find(t => /^(?:הערכה )?לפי (?:נתון הפליטה (?:הרשמי )?של הדגם|נתוני הדגם|משקל הרכב|המדידה הרשמית באירופה)/.test(t)) || "", el = /קוט״ש/.test(co);
        // an electric car's figure is the official one of its version where our specs file has it, and is told so; else it goes by the weight, and says that
        const own = [...new Set(Ws.map(w => (specRowMine(X, R, w) || {}).k > 0))], want = !el ? [/נתון הפליטה/] : own.map(b => b ? /המדידה הרשמית באירופה \(WLTP\)/ : /נתוני הדגם|משקל הרכב/);
        check(c, "specs.consumption_note", co ? want.some(r => r.test(nt)) : !nt, nt.slice(0, 60) || "(no note)", co ? "what the estimate rests on" + (el ? own.map(b => b ? " (official)" : " (weight)").join(" or") : "") : "(no estimate, no note)", ""); }
      const cons = spec("צריכה (הערכה)"), adj = /מותאם לשיטת המדידה/.test(n || ""), says = /ק״מ לליטר/.test(cons);
      // LPG: the model's official figure was measured on petrol, so there is no estimate, and the page says so
      const lpg = w => EYE2 && /גפ|גז/.test(String(pickE(R.sug_delek_nm, w.delek_nm) || "")) && !/טבעי|דחוס|דיזל|סולר|חשמל/.test(String(pickE(R.sug_delek_nm, w.delek_nm) || "")) && !/PLUG|פלאג|נטען|היברידי|חשמלי/.test(String(w.technologiat_hanaa_nm || R.technologiat_hanaa_nm || "").toUpperCase());
      if (EYE2 && P.tabs.specs) { const on = P.tabs.specs.cards.flatMap(x => x.notes).some(t => t.startsWith("ברכב שנוסע על גפ״מ אין כאן הערכת צריכה ועלות דלק")), exps = [...new Set(Ws.map(lpg))]; check(c, "specs.gas_note", exps.includes(on), on ? "said" : "(not said)", exps.map(b => b ? "said: the car runs on LPG" : "(not said)").join(" or "), `fuel=${R.sug_delek_nm || ""}`); }
      oneOf("specs.consumption", cons, Ws.map(w => { const fuel = String(pickE(R.sug_delek_nm, w.delek_nm) || ""), tech = String(w.technologiat_hanaa_nm || R.technologiat_hanaa_nm || "").toUpperCase(), kg = N(w.mishkal_kolel), dsl = /דיזל|סולר/.test(fuel);
        if (lpg(w)) return "";
        // by the model's weight; with none, a middling figure for a car alone (a scooter takes a quarter of it, a bus seven times as much)
        const off = evR(fuel) && (specRowMine(X, R, w) || {}).k; if (off > 0) return `${off} קוט״ש ל-100 ק״מ`;
        if (evR(fuel)) { const carR = /^(active|inactive)$/.test(X.primary || "") || X.primary === "import" && /פרטי|אחוד/.test(R.sug_rechev_nm || "");
          return posV(w.mishkal_kolel) ? `${[[1900, 14], [2300, 16], [2700, 19], [4000, 21], [Infinity, 33]].find(([to]) => kg < to)[1]} קוט״ש ל-100 ק״מ` : carR ? "17 קוט״ש ל-100 ק״מ" : ""; }
        if (!tech.includes("חשמלי") && (/PLUG|פלאג|נטען/.test(tech) || !tech && /חשמל\//.test(String(R.sug_delek_nm || "")))) return "";
        const now = posV(w.CO2_WLTP), g0 = N(firstPosE(w.CO2_WLTP, w.kamut_CO2) || 0), g = !now && adj && N(R.shnat_yitzur) <= 2021 ? (dsl ? g0 * 1.25 : g0 + 24) : g0, l = g / (dsl ? 26.4 : 23.2);
        return !g0 ? "" : says ? `${(100 / l).toFixed(1)} ק״מ לליטר` : `${l.toFixed(1)} ל׳ ל-100 ק״מ`; }), sp, `CO2_WLTP=${vals(Ws, "CO2_WLTP").join("|")} kamut_CO2=${vals(Ws, "kamut_CO2").join("|")} fuel=${R.sug_delek_nm || ""}`); }
    { const d = spec("מסנן חלקיקים"), r = (X.sets.dpf || [])[0], ex = r ? "הותקן" + (E(r.taarich_hatkana) ? "" : " ב-" + fd(r.taarich_hatkana)) : "";
      if (X.sets.dpf && !X.errs.dpf) check(c, "specs.dpf", sp(d) === ex, d, ex || "(not shown)", ""); }
    { const got = spec("יבואן"), exps = imp ? [""] : importerMine(ofTypeR(X.price || [], R), R);
      check(c, "specs.importer", exps.some(x => nameEq(x) === nameEq(got)), nameShape(got), [...new Set(exps.map(nameShape))].join(" / ") || "(not shown)", imp ? "personal import: none" : `price rows=${(X.price || []).length}`); } }
  // registered changes (tech dataset flags) and other register facts
  { const mods = cardOf(P, "overview", /^שינויים ברכב$/), f = l => { const x = mods && mods.facts.find(([k]) => k === l); if (x) return x[1];
      // the new look says "none" in one sentence for all four (gas only of a car that burns something), or names the ones the register holds
      const t = mods && !mods.facts.length ? sp(mods.text) : "", m = t.match(/^לא נרשמו ברכב שינויים(?: מאז שנרשם בישראל)?\. נבדקו: (.+?)\./); if (m) return m[1].split(", ").includes(l) ? "לא" : "";
      return /^לא נרשמו ברכב שינויים(?: מאז שנרשם בישראל)?:/.test(t) && (!/גז/.test(l) || /התקנת גפ״מ\./.test(t)) ? "לא" : ""; };
    for (const [l, k] of [["שינוי מבנה", "shinui_mivne_ind"], ["התקנת גפ״מ (גז)", "gapam_ind"], ["שינוי צבע", "shnui_zeva_ind"], ["שינוי מידת צמיגים", "shinui_zmig_ind"]]) {
      const noGas = EYE3 && k === "gapam_ind" && !flag(k) && Ws.map(w => evR(pickE(R.sug_delek_nm, w.delek_nm))), one = E(R[k]) || saidCh && k === "shinui_mivne_ind" && flag(k) ? "" : flag(k) ? "כן" : "לא", exs = !noGas ? [one] : [...new Set(noGas.map(ev => ev ? "" : one))];   // an electric car is not told that it has no gas
      check(c, "mods." + k, exs.includes(sp(f(l))), f(l), exs.map(x => x || "(not said)").join(" or "), ""); }
    // by the car: an electric one hears nothing of gas, a used import is told only of what changed here, and a change of structure is explained by the gas or by the drive
    if (LOOK) { const NM0 = [["שינוי מבנה", "shinui_mivne_ind"], ["התקנת גפ״מ (גז)", "gapam_ind"], ["שינוי צבע", "shnui_zeva_ind"], ["שינוי מידת צמיגים", "shinui_zmig_ind"]].filter(([, k]) => !E(R[k]) && !(saidCh && k === "shinui_mivne_ind" && flag(k))), used = usedR(R), since = used ? " מאז שנרשם בישראל" : "";
      const exs = [...new Set(Ws.map(w => { const ev = evR(pickE(R.sug_delek_nm, w.delek_nm)) && !flag("gapam_ind"), awd = String(pickE(...[R.hanaa_nm, w.hanaa_nm].filter(x => !unkR(x))) || "").toUpperCase().includes("4X4"), NM = NM0.filter(([, k]) => !(ev && k === "gapam_ind")), done = NM.filter(([, k]) => flag(k)).map(([l]) => l);
        return !NM.length ? "" : done.length ? `נרשמו ברכב שינויים: ${done.join(", ")}. שינוי כזה מחייב אישור של משרד הרישוי.${!done.includes("שינוי מבנה") ? "" : flag("gapam_ind") ? " ברכב עם גפ״מ שינוי המבנה הוא בדרך כלל ההתקנה עצמה, והפירוט מופיע ברישיון הרכב." : awd ? " שינוי מבנה יכול להיות למשל הגבהה או התקנת כננת, ופירוט השינוי מופיע ברישיון הרכב עצמו." : " פירוט השינוי מופיע ברישיון הרכב עצמו."}`
          : NM.length < (ev ? 3 : 4) ? `לא נרשמו ברכב שינויים${since}. נבדקו: ${NM.map(([l]) => l).join(", ")}.` : used ? `לא נרשמו ברכב שינויים${since}: מבנה, צבע${ev ? " ומידת צמיגים" : ", מידת צמיגים והתקנת גפ״מ"}.` : `לא נרשמו ברכב שינויים: לפי המאגר, המבנה, הצבע ומידת הצמיגים כמו ביציאה מהמפעל${ev ? "" : ", ולא נרשמה התקנת גפ״מ"}.`; }))];
      const t = mods ? sp(mods.text) : "", rest = mods && mods.facts.length ? sp(mods.facts.map(f => f.join("")).join("")) : "", said = t.slice(0, 320);
      check(c, "mods.sentence", exs.some(ex => ex ? t.startsWith(ex) && (rest || t.length < ex.length + 3) && !(!ex.includes("כננת") && /כננת/.test(t)) : !mods), said || "(no row)", exs.map(x => x || "(no row: the register has no change flags here)").join(" or "), `${used ? "a used import, " : ""}drive=${pickE(R.hanaa_nm, ...Ws.map(w => w.hanaa_nm)) || ""} ${NM0.map(([, k]) => `${k}=${R[k]}`).join(" ")}`); }
    if (!FX && mods) { const done = [["שינוי מבנה", "shinui_mivne_ind"], ["התקנת גפ״מ (גז)", "gapam_ind"], ["שינוי צבע", "shnui_zeva_ind"], ["שינוי מידת צמיגים", "shinui_zmig_ind"]].filter(([, k]) => k === "shinui_mivne_ind" ? structR : flag(k)).map(([l]) => l);
      const whyM = !EYE2 ? "" : " של משרד הרישוי." + (!done.includes("שינוי מבנה") ? "" : done.includes("התקנת גפ״מ (גז)") ? " ברכב עם גפ״מ שינוי המבנה הוא בדרך כלל ההתקנה עצמה, והפירוט מופיע ברישיון הרכב." : " (by the drive)");
      // a winch or a lift is an off-roader's: any other car is told only where the change is written; and an electric car hears nothing of gas
      const vary = EYE3 ? [...new Set(Ws.map(w => `${String(pickE(...[R.hanaa_nm, w.hanaa_nm].filter(x => !unkR(x))) || "").toUpperCase().includes("4X4")}|${evR(pickE(R.sug_delek_nm, w.delek_nm)) && !flag("gapam_ind")}`))].map(t => t.split("|").map(x => x === "true")) : [[true, false]];
      const exs = [...new Set(vary.map(([awd, ev]) => done.length ? `נרשמו ברכב שינויים: ${done.join(", ")}. שינוי כזה מחייב אישור${whyM.replace(" (by the drive)", awd ? " שינוי מבנה יכול להיות למשל הגבהה או התקנת כננת, ופירוט השינוי מופיע ברישיון הרכב עצמו." : " פירוט השינוי מופיע ברישיון הרכב עצמו.")}`
        : EYE2 && usedR(R) ? `לא נרשמו ברכב שינויים מאז שנרשם בישראל: מבנה, צבע${ev ? " ומידת צמיגים" : ", מידת צמיגים והתקנת גפ״מ"}.` : `לא נרשמו ברכב שינויים: לפי המאגר, המבנה, הצבע ומידת הצמיגים כמו ביציאה מהמפעל${ev ? "." : ", ולא נרשמה התקנת גפ״מ."}`))];
      check(c, "mods.sentence", exs.some(ex => sp(mods.text).startsWith(ex)) && !(EYE2 && !done.includes("שינוי מבנה") && /כננת|ההתקנה עצמה/.test(mods.text)) && !(EYE3 && vary.every(v => !v[0]) && /כננת/.test(mods.text)), sp(mods.text).slice(0, 240), exs.join(" or "), `${usedR(R) ? "a used import, " : ""}drive=${pickE(R.hanaa_nm, ...Ws.map(w => w.hanaa_nm)) || ""}`); }
    if (FX && mods) { const exV = mods.facts.some(([, x]) => x === "כן") ? "נרשמו" : "לא נרשמו"; check(c, "mods.row_value", mods.val === exV, mods.val || "(nothing)", exV, ""); }
    // "מה נבדק" has a changes line only when the register has the flags: a vehicle without them (no technical row) was not checked for changes,
    // so the line is left out rather than ticked "none" (index.html modsOf, 28.10)
    { const ck = cardOf(P, "buy", /^מה נבדק/), MK = ["shinui_mivne_ind", "gapam_ind", "shnui_zeva_ind", "shinui_zmig_ind"];
      const ex = !MK.some(k => !E(R[k])) ? "" : MK.some(k => String(R[k]).trim() === "1") ? "נרשמו שינויים ברכב" : "לא נרשמו שינויי מבנה, גפ״מ או צבע";
      const sh = ck ? ck.items.filter(t => t === "נרשמו שינויים ברכב" || t === "לא נרשמו שינויי מבנה, גפ״מ או צבע").join(" | ") : "";
      if (ck && !X.errs.tech && !P.head.errs.includes("tech"))   // a technical register that did not answer one side says nothing about the page
        check(c, "mods.checks_line", sh === ex, sh || "(no line)", ex || "(no line: the register has no change flags here)", MK.map(k => `${k}=${R[k] ?? ""}`).join(" ")); }
    check(c, "specs.engine_model", sp(spec("דגם מנוע")) === sp(R.degem_manoa || ""), spec("דגם מנוע"), R.degem_manoa || "", "");
    const byEu = !EYE ? "" : [[/^M1$/, "פרטי"], [/^M[23]$/, "אוטובוס"], [/^N1$/, "מסחרי"], [/^N2$/, "מסחרי או משאית"], [/^N3$/, "משאית או רכב עבודה"], [/^L7$/, "רכב זעיר"], [/^L\d$/, "אופנוע או קטנוע"], [/^O\d$/, "גרור"], [/^T\d$/, "טרקטור"]].filter(([re]) => re.test(euR(R))).map(x => x[1])[0] || (EYE2 && /^M/.test(sdR(R)) ? "מסחרי" : "");   // the active register names no kind: a commercial licence is its type "M"
    check(c, "specs.vehicle_type", sp(spec("סוג רכב")) === signR(pickE(R.sug_rechev_nm, R.kvutzat_sug_rechev) || byEu), spec("סוג רכב"), pickE(R.sug_rechev_nm, R.kvutzat_sug_rechev) || byEu, E(R.sug_rechev_nm) && !E(R.kvutzat_sug_rechev) ? "the register's group (kvutzat_sug_rechev)" : "");
    const kn = x => /לא ידוע/.test(String(x || "")) ? "" : x;   // a register's "unknown" is no answer: the page shows no such row (24.12)
    oneOf("specs.drive", spec("הנעה"), Ws.map(w => pickE(kn(R.hanaa_nm), kn(w.hanaa_nm))));
    if (imp) { const sy = factOf(P, "overview", /^רישוי וטסט$/, "סוג יבוא"); check(c, "status.import_type", sp(sy) === sp(R.sug_yevu || ""), sy, R.sug_yevu || "", ""); } }
  // licence fee: the model row's fee group, private cars and (FEE_M: a page from 28.12.2026) commercial ones of up to 3,500 kg
  { const fee = N(dig(factOf(P, "overview", /^רישוי וטסט$/, "אגרת רישוי שנתית (הערכה)")));   // a row of "רישוי וטסט"; the price group is no longer shown
    const groups = [...new Set(W0.map(w => N(w.kvuzat_agra_cd)))].filter(x => FEE[x]), type = String(R.sug_degem || "P").toUpperCase(), priv = type === "P" || FEE_M && type === "M" && !W0.some(w => N(w.mishkal_kolel) > 3500);
    // the ministry's columns go by the car's age (up to 3 years, 4-6, 7-10, older), so they move every January; what counts is the renewal date written in the licence (Traffic
    // Regulations, 272(a); 28.12.2026), so a licence that ends next year is priced by next year's columns, and one that ended last year, paid late, by last year's (272(b): the
    // higher of the two)
    const lic = FEE_END ? toD(R.tokef_dt) : null, now = today.getFullYear(), ends = lic ? lic.getFullYear() : now, y0 = ends > now ? now + 1 : ends === now - 1 ? ends : now, col = y >= y0 - 2 ? 0 : y >= y0 - 5 ? 1 : y >= y0 - 9 ? 2 : 3;
    const exp = priv && groups.length && !isNaN(y) && !cancelled && !(EYE2 && pubUse) ? [...new Set(groups.map(gr => String(FEE[gr][col] + 135)))] : [];
    const shown = fee ? String(fee) : "";
    check(c, "fee.licence", exp.length ? exp.includes(shown) : !fee, shown || "(no fee)", exp.join(" or ") || "(no fee)", `kvuzat_agra_cd of the model row=${W0.map(w => w.kvuzat_agra_cd ?? "").join(",")} sug_degem=${R.sug_degem || ""} year=${y}`);
    // a fee from a borrowed model row says whose row it is (index.html tabOverview, 28.10)
    const n = sp(((cardOf(P, "overview", /^רישוי וטסט$/) || {notes: []}).notes.find(t => /^האגרה לפי התעריף הרשמי/.test(t))) || ""), B = "היא מחושבת לפי נתוני הדגם של";
    const exps = [...new Set(Ws.map(w => !Object.keys(w).length || ownRowR(w, R) ? "" : sp(`${B} ${rowAtR(w)}`)))];
    if (n) check(c, "fee.borrowed_note", exps.some(e => e ? n.includes(e + ",") : !n.includes(B)), n.includes(B) ? n.slice(n.indexOf(B), n.indexOf(B) + 70) : "(the fee's own model row)", exps.map(e => e || "(the fee's own model row)").join(" or "),
      `car ${R.sug_degem || ""}/${R.shnat_yitzur || ""}/${sp(R.ramat_gimur)}; first model row ${W0.map(w => `${w.sug_degem || ""}/${w.shnat_yitzur || ""}/${sp(w.ramat_gimur)}`).join(" | ")}`); }
  // list price and the value estimate: none for a personal import or a car off the road
  { const card = cardOf(P, "buy", /^(שווי משוער|המחיר)$/) || {grid: [], notes: [], text: ""}, g = card.grid, sh = N(dig((g.find(x => /^((מחיר )?מחירון כחדש|מחיר כשהיה חדש)$/.test(x.k)) || {}).v));
    const cand = imp || cancelled || isNaN(N(R.shnat_yitzur)) ? [] : priceMine(ofTypeR(X.price || [], R), R), ex = [...new Set(cand.map(x => N(x.r.mehir)))];
    check(c, "price.list", ex.length ? ex.includes(sh) : !sh, sh || "(none)", ex.join(" / ") || (imp ? "(none: a personal import)" : cancelled ? "(none: off the road)" : "(none)"), `price rows for model=${(X.price || []).length}, years=${[...new Set((X.price || []).map(r => r.shnat_yitzur))].sort().join(",")}`);
    if (sh) { const note = card.notes.some(t => /^מחיר המחירון לפי/.test(t)), expN = [...new Set(cand.filter(x => N(x.r.mehir) === sh).map(x => !x.own))];
      check(c, "price.borrowed_note", expN.includes(note), note ? "note shown" : "(none)", expN.map(b => b ? "note: the price of another year or type" : "(none)").join(" or "), cand.map(x => `${x.r.sug_degem || ""}/${x.r.shnat_yitzur}/${sp(x.r.ramat_gimur)}`).join(" | "));
      const vc = g.find(x => /^שווי (משוער )?היום/.test(x.k)) || {k: "", v: ""}, vt = vc.v || "";
      // made of the price as new and the year, and of the km and the hands only where the registers have them
      const kM = kmMine(R), and = a => a.length > 1 ? a.slice(0, -1).join(", ") + " ו" + a.at(-1) : a[0], has = [!!kM.km && kM.years >= .5, handsX > 0], madeOf = `לפי ${and(["מחירון", "שנה", ...["ק״מ", "ידיים"].filter((_, i) => has[i])])}, בלי ${and([...["ק״מ", "ידיים"].filter((_, i) => !has[i]), "מצב הרכב", "תאונות"])}.`;
      const rng = (vt.match(/([\d,]+)–([\d,]+)/) || []).map((x, i) => i ? x.replace(/,/g, "") : x);   // a range from at least one thousand up, never "1–1" (20,000 real pages, 24.12.2026)
      if (EYE2 && vt) check(c, "value.thousands", !/\d{4}/.test(vt), vt, "a sign between the thousands", "");   // "1236–1511": a car of a million and more, 3 of 1,040 (25.12.2026)
      // "(הערכה)" in the figure's own label, and one line on what it is made of and what it leaves out (the rest is in the terms, 25.12.2026)
      // the new look: what it is made of, the counts of the model too where the page has them for this name (a van's and a pickup's are not used)
      const cdN = N(R.tozeret_cd), withN = SOLD && P.raw ? [...new Set(Ws.map(w => { const m = String(E(R.sug_degem) ? w.sug_degem ?? "" : R.sug_degem).trim().toUpperCase() === "M"; return P.raw.val > 0 && cdN > 0 && !E(pickE(R.kinuy_mishari, w.kinuy_mishari)) && !(m && !/פנאי/.test(String(w.merkav || ""))) && (!m || P.raw.val === 2); }))] : [false];
      const madeN = withN.map(k => `לפי ${and(["מחירון", "שנה", ...["ק״מ", "ידיים"].filter((_, i) => has[i]), ...(k ? ["כמה הדגם נפוץ"] : [])])}, בלי ${and([...["ק״מ", "ידיים"].filter((_, i) => !has[i]), "מצב הרכב", "תאונות"])}.`);
      if (LOOK) check(c, "value.labelled_estimate", /\(הערכה\)/.test(vc.k) && card.notes.some(t => madeN.some(m => t.startsWith(m + " אצל סוחר"))) && +rng[1] >= 1 && +rng[2] > +rng[1], `${vc.k}: ${vt} / ${(card.notes.find(t => /לפי מחירון/.test(t)) || "(no line)").slice(0, 100)}`, `a range, '(הערכה)' in its label, and the line on what it is made of: ${madeN.join(" or ")}`, `counts=${(P.raw || {}).val}`);
      else if (FX) check(c, "value.labelled_estimate", /\(הערכה\)/.test(vc.k) && card.notes.some(t => /^הערכה לפי מחירון/.test(t)) && /[\d,]+–[\d,]+/.test(vt), `${vc.k} ${vt} / ${(card.notes.slice(-1)[0] || "").slice(0, 40)}`, "a range under '(הערכה)', and a line on what it is made of", "");
      else check(c, "value.labelled_estimate", /\(הערכה\)/.test(vc.k) && (EYE ? card.notes.some(t => t.startsWith(madeOf + " אצל סוחר")) : /לפי מחירון, שנה, ק״מ וידיים, בלי מצב הרכב ותאונות/.test(card.text)) && +rng[1] >= 1 && +rng[2] > +rng[1], `${vc.k}: ${vt} / ${(card.notes.find(t => /לפי מחירון/.test(t)) || "(no line)").slice(0, 60)}`, `a range, '(הערכה)' in its label, and the line on what it is made of${EYE ? ": " + madeOf : ""}`, "");
      // an inactive car's range is a car on the road's: the card says so (deep audit 12/2026: a car off the road since 2017 valued as one that drives)
      if (inactive && /[\d,]+–[\d,]+/.test(vt)) check(c, "value.inactive_note", card.notes.some(t => /רשום כלא פעיל/.test(t)), (card.notes.find(t => /לא פעיל/.test(t)) || "(no note)").slice(0, 60), "a note that the car is registered as inactive", regs);
      // a car that may have been a taxi: the range is that of a car private from its first day, and the card says so
      if (pubSaw !== null && /[\d,]+–[\d,]+/.test(vt)) check(c, "value.was_public", card.notes.some(t => /^ההערכה היא לרכב שהיה פרטי מההתחלה/.test(t)) === !!pubSaw, (card.notes.find(t => /מההתחלה/.test(t)) || "(no note)").slice(0, 60), pubSaw ? "a note that the range is a private car's" : "(no note)", "");
      // so is a public registration that stands: the range is a private car's (deep audit 12/2026: two taxis of 2026 valued as private cars)
      if (pubUse && !cancelled && /[\d,]+–[\d,]+/.test(vt)) check(c, "value.public_note", card.notes.some(t => /רשום כרכב ציבורי/.test(t)), (card.notes.find(t => /ציבורי/.test(t)) || "(no note)").slice(0, 60), `a note that the vehicle is registered as public (${pubType})`, regs); }
    // the part the car's past took off is said beside the value, and a rental's advice does not ask for it a second time
    if (pastX) { const rg = /[\d,]+–[\d,]+/.test((g.find(x => /^שווי/.test(x.k)) || {}).v || ""), line = card.notes.find(t => /^ההערכה כבר כוללת הפחתה/.test(t)) || "", want = rg ? pastX.line : "";
      if (sh || line) check(c, "value.past_off", sp(line) === want, line || "(no note)", want || "(no note)", pastX.ev);
      const ic = cardOf(P, "overview", /^מידע חשוב/) || {items: [], text: ""}, rent = ic.items.some(t => /השכרה/.test(t)), again = /בקשו הנחה במחיר|קחו את זה בחשבון במחיר/.test(ic.text), in1 = /כבר כוללת הפחתה על זה/.test(ic.text);
      if (rent) check(c, "insight.rental_advice", rg && pastX.rental ? in1 && !again : again && !in1, in1 ? "the value has it already" : again ? "ask for a discount" : "(no advice)", rg && pastX.rental ? "the value has it already" : "ask for a discount", pastX.ev); }
    if (!sh) { const want = cancelled ? "הרכב ירד מהכביש, ולכן אין לו הערכת שווי." : imp ? "מחירון היבואן הרשמי לא חל על רכב ביבוא אישי, ולכן אין כאן מחיר מחירון והערכת שווי." : "אין במאגר מחיר מחירון לדגם הזה, ולכן אין הערכת שווי.";
      // since 1.39 the card also holds the asking-price field and the save button, so the sentence is read inside it; a car off the road has no price card
      const vf = sp(card.text); check(c, "value.fallback", (cancelled && !vf) || (vf.includes(want) && !/[\d,]+–[\d,]+/.test(vf)), vf.slice(Math.max(0, vf.indexOf("אין") - 10), Math.max(0, vf.indexOf("אין")) + 80) || vf.slice(0, 80), want, ""); } }
  // version B: the overview's row says the range of the buy tab, and is not there without one
  if (FX) { const rg = t => (String(t || "").match(/[\d,]+–[\d,]+/) || [""])[0], row = P.tabs.overview.rows.find(r => /^שווי היום/.test(r.t)), b = rg(((cardOf(P, "buy", /^המחיר$/) || {grid: []}).grid.find(x => /^שווי היום/.test(x.k)) || {}).v);
    check(c, "value.row_value", row ? !!b && rg(row.v) === b : !b, row ? row.v : "(no row)", b || "(no row)", "the overview's row beside the buy tab");
    if (LOOK) { const f4 = rg((P.head.facts4.find(f => /^שווי \(הערכה\)$/.test(f.k)) || {}).v); check(c, "value.fact", f4 === b, f4 || "(no fact)", b || "(no fact)", "the fact under the name beside the buy tab");
      // the bar: the range as a part of the price as new, only where it ends under that price. The page draws it from the estimate itself and I read it in whole
      // thousands, so half a thousand each way is allowed
      const bc = cardOf(P, "buy", /^המחיר$/) || {grid: [], fig: null}, list = N(dig((bc.grid.find(x => /^((מחיר )?מחירון כחדש|מחיר כשהיה חדש)$/.test(x.k)) || {}).v)), [lo, hi] = b ? b.split("–").map(x => N(dig(x)) * 1000) : [0, 0];
      const pc = x => x / list * 100, tol = list ? 500 / list * 100 + 0.1 : 0, wrong = g => { if (!b || !list) return g ? "a bar with no range or no price" : ""; if (!g) return hi + 500 < list ? "(no bar)" : ""; if (hi - 500 >= list) return "a bar for a range that does not end under the price as new";
        const n = N((g.t[0].match(/^(?:נשארו כ-|כ-)(\d+)%(?: מהמחיר כחדש)?$/) || [])[1]), mid = pc((lo + hi) / 2); return !(Math.abs(n - mid) <= 0.5 + tol) || N(dig(g.t[1])) !== list || Math.abs(g.w[0] - Math.max(1.5, pc(lo))) > tol || Math.abs(g.w[0] + (g.w[1] || 0) - pc(hi)) > 2 * tol ? `${g.t.join(" | ")} [${g.w.join(" ")}]` : ""; };
      const bad = [wrong((row || {}).fig), wrong(bc.fig)]; check(c, "value.fig", !bad.some(Boolean), bad.map((x, i) => x && `${i ? "buy tab" : "overview"}: ${x}`).filter(Boolean).join("; "), b && list ? `about ${pc((lo + hi) / 2).toFixed(1)}% of ${list} [${pc(lo).toFixed(1)} ${pc(hi - lo).toFixed(1)}]` : "(no bar)", ""); } }
  // cars of this model and year (modelstats, monthly: on the road and off it) vs a live count of the active register
  { const ms = cardOf(P, "buy", MS_T), m = ms ? (ms.text.match(/הנתונים של ([\d,]+) רכבים משנתון (\d{4})/) || null) : null;
    // version B: the closed row says the verdict in two or three words
    if (LOOK && ms) { const p = (ms.text.match(/רכבים שירדו מהכביש סופית: ([\d.]+%)/) || [])[1]; const exV = `${p} ירדו מהכביש${html.includes("ירדו מהכביש סופית`, html") ? " סופית" : ""}`; check(c, "stats.row_value", ms.val === exV, ms.val || "(nothing)", exV, ""); }
    else if (FX && ms) { const v = (ms.text.match(/^(?:במדד אחד הדגם הזה|הדגם הזה, בשנתון הזה,|בסך הכול הדגם הזה) [^.]*\./) || [""])[0], exV = !v ? "נתוני הדגם" : /^במדד אחד/.test(v) ? "תלוי במדד" : /פחות טוב מהממוצע/.test(v) ? "פחות טוב מהממוצע" : /טוב מהממוצע/.test(v) ? "טוב מהממוצע" : "קרוב לממוצע";
      check(c, "stats.row_value", ms.val === exV, ms.val || "(nothing)", exV, v); }
    // the new look: each figure with what it is held against, a word and two bars. The word follows the two figures, the car's km is its own, and the bars are as long as the figures
    // (both are rounded for the screen, so a figure stands for all that is written the same way: 0.2% beside 0.1% can be 0.16 beside 0.13)
    if (LOOK && ms) { const fg = t => ((String(t).split(": ")[1] || "").match(/^\d[\d,]*(?:\.\d+)?/) || [""])[0], num = t => N(fg(t)), half = t => .5 / 10 ** (fg(t).split(".")[1] || "").length, kmS = kmMine(R).km, wrong = ms.mst.filter(r => { const a = num(r.t), b = num(r.n), own = /^ק״מ/.test(r.t);
        if (!r.n) return !!r.w || r.bars.length > 0;
        const want = own ? (b < a * 0.9 ? "g פחות ק״מ" : b <= a * 1.1 ? "n דומה" : "y יותר ק״מ") : a === b ? "n דומה לממוצע" : r.w === "בלי הבדל ברור" ? "n בלי הבדל ברור" : a < b ? "n פחות מהממוצע" : "n יותר מהממוצע";
        if (!a && !b) return `${r.c} ${r.w}` !== "n דומה לממוצע" || r.bars.length > 0;   // two zeros have nothing to draw
        return `${r.c} ${r.w}` !== want || own && b !== kmS || r.bars.length !== 2 || r.bars[own ? 0 : 1].o !== true || r.bars[own ? 1 : 0].o || (r.bars[0].w + .05) * (b + half(r.n)) < (a - half(r.t)) * (r.bars[1].w - .05) || (r.bars[0].w - .05) * (b - half(r.n)) > (a + half(r.t)) * (r.bars[1].w + .05); });
      check(c, "stats.words", ms.mst.length > 0 && !wrong.length, wrong.map(r => `${r.t} | ${r.n} | ${r.w} [${r.c}] ${r.bars.map(x => x.w + (x.o ? "o" : "")).join(" ")}`).join("; ") || `${ms.mst.length} rows`, "each word and its bars as the two figures say", kmS ? `km=${kmS}` : ""); }
    if (m && X.cohort != null) { const sh = N(m[1]); check(c, "counts.model_year_active", sh >= X.cohort * 0.85, sh, `>= ~${X.cohort} (active rows with kinuy_mishari="${R.kinuy_mishari}" and year ${y})`, "");
      if (sh > X.cohort * 2.5 + 50) NOTES.push(`${c.id}: "הדגם הזה מול הממוצע" counts ${sh} cars for ${sp(R.kinuy_mishari)} ${y}, of which ${X.cohort} carry this exact model name (variants folded together)`); } }
  // ---- 24.12.2026, from audit-blind.mjs: what stood on the page with nothing held against it
  const whole = !P.head.lost.some(k => k !== "recall" && k !== "catalog") && !Object.keys(X.errs).length, cardsAll = Object.values(P.tabs).flatMap(t => t.cards), stl = (P.raw || {}).stl || null, stlOn = stl ? (stl.all || []).filter(x => !(new Date(x.until + "T23:59:59") < now)) : [], stlNow = STL_ONE ? new Set(stlOn.map(x => (String(x.cond).match(/ת״צ (\d[\d-]+)/) || [])[1] || x.t + x.cond)).size : stlOn.length;   // two entries of one class action, or of the same words, are one settlement
  // a date said again, in the checked rows, the transfer check, the findings, the banner or a note, is the register's own
  { const all = sp([...P.head.banners, ...Object.values(P.tabs).map(t => t.text), (P.head.line || {}).text || ""].join(" ")).replace(/התג הונפק ב-[\d/]+/g, ""), D = "(\\d\\d/\\d\\d/\\d{4})";
    const rep = (field, res, ex, ev) => { const got = [...new Set(res.flatMap(re => [...all.matchAll(new RegExp(re, "g"))].map(m => m[1])))]; if (got.length) check(c, field, got.every(x => x === ex), got.join(" / "), ex || "(no such date)", ev); };
    rep("dates.licence", ["טסט בתוקף עד ?" + D, "הטסט פג(?: ב-| ?)" + D, "\\(פג ב-" + D, "מופיע עד " + D, "רישיון הרכב בתוקף עד " + D, "הרישיון של הרכב נגמר ב-" + D, "הרישיון (?:בתוקף עד|פג ב-) ?" + D], E(R.tokef_dt) ? "" : fd(R.tokef_dt), `tokef_dt=${R.tokef_dt || ""}`);
    rep("dates.last_test", ["טסט מ-" + D, "לפי הטסט האחרון, " + D, "טסט אחרון ?" + D], E(R.mivchan_acharon_dt) ? "" : fd(R.mivchan_acharon_dt), `mivchan_acharon_dt=${R.mivchan_acharon_dt || ""}`);
    rep("dates.cancelled", ["בוטל סופית ב-" + D, "(?:ירד מהכביש|המספר בוטל) ?" + D], E(R.bitul_dt) ? "" : fd(R.bitul_dt), `bitul_dt=${R.bitul_dt || ""}`);
    if (X.catMeta) rep("dates.recall_reach", ["שנפתחו? עד " + D], reachTo, "how far the per-car recall list runs");
    if (stl) { rep("dates.settlements", ["(?:עודכן ב-|נכון ל-)(\\d{1,2}/\\d{4})"], /^\d{4}-\d\d/.test(stl.d) ? `${+stl.d.slice(5, 7)}/${stl.d.slice(0, 4)}` : "10/2026", ""); rep("settlements.checked_count", ["נבדקו? מול (\\d+) הסדרים"], String(stlNow), `${stl.to.length} in the list`); }
    // and no date stands on the page that no row of the car, a recall of its maker or a settlement holds
    const on = v => { v = String(v ?? ""); return [...(/^\d{4}-?\d{2}-?\d{2}/.test(v) ? [fd(v)] : []), ...(v.match(/\d\d\/\d\d\/\d{4}/g) || [])]; }, rowsD = [...Object.entries(X.sets).filter(([k]) => k !== "tag").flatMap(([, r]) => r || []), ...((X.catRec || {}).rows || []), ...((X.catRec || {}).x || []), ...(RECALL_LIST || []).filter(r => openIds.includes(String(r.RECALL_ID).trim()))];
    const holds = new Set([...rowsD.flatMap(r => Object.values(r).flatMap(on)), ...(stl ? [...stl.to, ...(stl.all || []).flatMap(x => { const b = (x.rule || {}).by || {}; return [b.d, b.to]; })].flatMap(on) : []), reachTo, `${String(now.getDate()).padStart(2, "0")}/${String(now.getMonth() + 1).padStart(2, "0")}/${now.getFullYear()}`]), lone = [...new Set(all.match(/(?<![\d/])\d\d\/\d\d\/\d{4}/g) || [])].filter(x => !holds.has(x));
    if (whole && (X.catRec !== undefined || E(R.tozeret_cd) || E(R.degem_cd))) check(c, "dates.known", !lone.length, lone.join(" / ") || "(all known)", "(a date of the car's rows, a recall or a settlement)", "");
    // the tag's own date is personal: counted, never printed; of two tags the newer one is told
    const tk = Object.keys((X.sets.tag || [])[0] || {}).find(k => /HAFAKAT/i.test(k)), tg = [...(X.sets.tag || [])].sort((a, b) => N(String(b[tk] ?? "").replace(/\D/g, "").slice(0, 8)) - N(String(a[tk] ?? "").replace(/\D/g, "").slice(0, 8)))[0]; if (tg && !X.errs.tag && !P.head.lost.includes("tag")) check(c, "tag.date", sp(FC.text).includes("התג הונפק" + (tk && !E(tg[tk]) ? ` ב-${fd(tg[tk])}.` : ".")), "", "", "", true); }
  // "מה נבדק": the whole list with its ticks, in its order. A row that sends to the importer about a model recall is held against the recall list apart
  { const ck = noBuy ? null : cardOf(P, "buy", /^מה נבדק/), rec = t => /^ייתכן ריקול|לא ידוע אם הרכב נכלל/.test(t), MK = ["shinui_mivne_ind", "gapam_ind", "shnui_zeva_ind", "shinui_zmig_ind"], thin = imp || E(R.tozeret_cd) || E(R.degem_cd), stL = (cardOf(P, "recalls", /הסדר פשרה/) || {stl: []}).stl, st = stL.length;
    if (ck && whole && stl) { const sh = ck.items.map((t, i) => (ck.marks[i] === "ok" ? "✓ " : ck.lv[i] === "info" ? "· " : "! ") + t).filter(t => !rec(t.slice(2)));
      const ex = [cancelled ? "! " + GONE : inactive ? "! הרכב רשום כלא פעיל" : hold ? "! " + hold.status : X.primary ? "✓ הרכב פעיל ולא בוטל" : "! הרכב לא מופיע כרגע במאגר הרכבים הפעילים", LIC && (LIC.k === "ok" ? "✓ " : "! ") + licSay(LIC, !!feeMine(R, pubUse, LIC)),
        recUnknown ? "! ריקולים: מידע לא זמין כרגע" : openIds.length ? `! ${openIds.length === 1 ? "ריקול פתוח אחד" : `${openIds.length} ריקולים פתוחים`}` : `✓ לא נמצא ריקול פתוח${thin || LOOK ? " ברשימה לפי מספר רישוי" : ""}`,
        (P.head.ownMirror || (X.sets.owners || []).some(r => !E(r.baalut))) && "✓ נבדקה היסטוריית הבעלות",
        ...(CHK4 ? ins.filter(t => !HAS_ROW(t) && FIND_K[1][1].test(t) && !/^הרכב לא (?:פעיל|מופיע כרגע)|הרישיון (?:לא בתוקף|חודש)|חידוש הרישיון/.test(t) && !(hold && t === hold.status)).map(t => "! " + t) : []), MK.some(k => !E(R[k])) && (MK.some(flag) ? (bigCh ? "! " : "· ") + "נרשמו שינויים ברכב" : "✓ לא נרשמו שינויי מבנה, גפ״מ או צבע"),
        !cancelled && !imp && (!stl.to.length ? "! הסדרי פשרה: מידע לא זמין כרגע" : st ? `! ייתכן שהרכב נכלל ב${LOOK && stL.every(t => byCourt(t, stl.all)) ? "פסק דין" : "הסדר פשרה"} מול היבואן` : "✓ לא נמצא הסדר פשרה מוכר לדגם ולשנתון")].filter(Boolean);
      const off = [...sh.filter(t => !ex.includes(t)), "/", ...ex.filter(t => !sh.includes(t))];
      check(c, "buyer.checks_rows", sh.join("|") === ex.join("|"), off.slice(0, off.indexOf("/")).join(" | ") || (sh.length === ex.length ? "(another order)" : "(fewer rows)"), off.slice(off.indexOf("/") + 1).join(" | ") || ex.join(" | "), ""); }
    if (ck && !cancelled && !recUnknown) { const has = ck.items.some(rec); check(c, "recalls.checks_row", has ? recRow.may : !recRow.must, has ? ck.items.filter(rec).join(" | ") : "(no such row)", recRow.must ? "a row that sends to the importer" : recRow.may ? "(either)" : "(no such row)", ""); } }
  // the transfer check's closed row lists what needs settling, what did not answer and what to ask about: each by its subject and its mark
  if (FX && !LOOK && !cancelled && whole) { const row = cardOf(P, "buy", /^אפשר להעביר בעלות/), b = row && row.xfer[0], ID = [["tag", /תג חניה|תגי החניה/], ["inactive", /^הרכב רשום כלא פעיל/], ["test", /^(?:טסט בתוקף|הטסט פג|נמצא טסט|תוקף הטסט|הרישיון (?:בתוקף|פג))/], ["public", /ציבורי/], ["import", /יבוא ה?אישי/], ["recall", /ריקול/]];
    if (b) { const id = r => `${r.k} ${hold && r.t.startsWith(hold.status) ? "hold" : (ID.find(([, re]) => re.test(r.t)) || ["?"])[0]}`, sh = b.rows.map(id).filter(x => !/ tag$/.test(x)), rc = sh.includes("unk recall"), lostC = P.head.lost.includes("catalog");
      const ex = [inactive && "bad inactive", !LIC ? "unk test" : LIC.k === "ok" ? ENDS && LIC.days <= 30 ? `${LIC.days <= 7 ? "warn" : "unk"} test` : "" : `${LIC.k === "bad" ? "bad" : "warn"} test`, hold && "warn hold", recUnknown ? "unk recall" : openIds.length ? "warn recall" : recRow.must || lostC || rc && recRow.may ? "unk recall" : "", imp && "unk import", pubUse && "warn public"].filter(Boolean);
      check(c, "buyer.transfer_rows", sh.join(", ") === ex.join(", "), sh.join(", ") || "(no rows)", ex.join(", ") || "(no rows)", b.rows.filter(r => !/תג/.test(r.t)).map(r => r.t.slice(0, 30)).join(" / ")); } }
  if ((!FX || LOOK) && !cancelled && whole) { const xs = (P.tabs.buy || {cards: []}).cards.flatMap(x => x.xfer || []), ID = [["tag", /תג חניה|תגי החניה/], ["inactive", /^הרכב רשום כלא פעיל/], ["test", /^(?:טסט בתוקף|הטסט פג|נמצא טסט|תוקף הטסט|הרישיון (?:בתוקף|פג))/], ["public", /ציבורי/], ["import", /יבוא ה?אישי/], ["lien", /^שעבוד/], ["partners", /^(?:רכב שרשום|כשהרכב רשום) על כמה בעלים/], ["heirs", /^אם הבעלים נפטר/], ["recall", /ריקול/]];
    const id = r => `${r.k} ${hold && r.t.startsWith(hold.status) ? "hold" : (ID.find(([, re]) => re.test(r.t)) || ["?"])[0]}`, gone = P.head.lost.includes("catalog");
    if (xs.length) { const want = (full, rc) => [inactive && "bad inactive", !LIC ? "unk test" : LIC.k === "ok" ? ENDS && LIC.days <= 30 ? `${LIC.days <= 7 ? "warn" : "unk"} test` : full && "ok test" : `${LIC.k === "bad" ? "bad" : "warn"} test`, hold && "warn hold", recUnknown ? "unk recall" : openIds.length ? "warn recall" : recRow.must || gone || rc && recRow.may ? "unk recall" : "", imp && "unk import", pubUse && "warn public", ...(full ? ["unk lien", "unk partners", !(EYE3 && ownerX) && "unk heirs"] : [])].filter(Boolean).join(", ");
      const off = xs.map(b => { const sh = b.rows.map(id).filter(x => !/ tag$/.test(x)), ex = want(sh.includes("unk lien"), sh.includes("unk recall")); return sh.join(", ") === ex ? null : [sh.join(", ") || "(no rows)", ex || "(no rows)"]; }).filter(Boolean);
      check(c, "buyer.transfer_rows", !off.length, off.map(x => x[0]).join(" || ") || "(as in the registers)", off.map(x => x[1]).join(" || ") || "(as in the registers)", xs.flatMap(b => b.rows).filter(r => !/תג/.test(r.t)).map(r => r.t.slice(0, 24)).join(" / ").slice(0, 200)); } }
  // who sells the car: a firm has a licence in its name and someone who may sell for it, a dealer the same, and a private owner an identity card, a home and a morning to meet in
  if (EYE3 && !cancelled && whole && P.tabs.buy) { const t = sp(P.tabs.buy.text), W = [["company", "הרכב רשום על חברה. ודאו ששם החברה מופיע ברישיון הרכב העדכני, ובקשו אישור שהמוכר מורשה למכור בשמה."], ["dealer", "הרכב רשום על סוחר. ודאו ששם הסוחר מופיע ברישיון הרכב העדכני, ושמי שמוכר לכם פועל בשמו."], ["", "שמו ומספר תעודת הזהות שלו מופיעים ברישיון הרכב העדכני."], ["", "במכירה פרטית, מומלץ להיפגש בבית המוכר ובאור יום."]];
    if (t.includes("בעסקה עם סוחר, בקשו בכתב")) { const got = W.filter(([, w]) => t.includes(w)).map(([k]) => k || "a private owner"), ex = W.filter(([k]) => k === ownerX).map(([k]) => k || "a private owner"); check(c, "buyer.owner_step", got.join(", ") === ex.join(", "), got.join(", ") || "(none)", ex.join(", "), `baalut=${R.baalut || ""}`); } }
  // the company-car benefit, worked out again from the list price: indexed from the year on the road, capped, the year's rate, less what a green car gets
  { const u = cardsAll.find(x => /^שווי שימוש/.test(x.title)), road = N((String(R.moed_aliya_lakvish || "").match(/(?:19|20)\d{2}/) || [])[0] || NaN) || y, cand = imp || isNaN(y) ? [] : priceMine(ofTypeR(X.price || [], R), R);
    const kind = P.head.drive, g = {"חשמלי": USAGE_R.ev, "פלאג-אין": USAGE_R.phev, "היברידי": USAGE_R.hybrid}[kind] || 0, on = road >= 2010 && ["", "P"].includes(String(R.sug_degem ?? "").toUpperCase()) && !(EYE2 && pubUse);
    const mo = !on ? [] : [...new Set(cand.map(x => { let i = 1; for (let k = road; k < USAGE_R.year; k++) i *= 1 + (CPI_R[k] || 0) / 100; return Math.max(0, Math.round((Math.min(N(x.r.mehir) * i, USAGE_R.cap) * USAGE_R.rate - g) / 10) * 10); }))];
    const v = k => (u && (u.grid.find(x => x.k === k) || {}).v || "").replace(/[^\d,]/g, ""), less = u && u.text.match(/כולל הפחתה של ([\d,]+) ₪ לרכב (\S+?)[.,]?(?= |$)/), sh = v("לחודש") ? `${v("לחודש")} a month, ${v("לשנה")} a year, closed: ${u.count}${less ? `, less ${less[1]} (${less[2]})` : ""}` : "(no sum)";
    const ex = mo.map(m => `${fmt(m)} a month, ${fmt(m * 12)} a year, closed: ${fmt(m)} ₪ לחודש${g ? `, less ${fmt(g)} (${kind})` : ""}`);
    if (KINDS && (cancelled || kindR(X, R) !== "car")) check(c, "usage.no_card", !u, u ? "(card shown)" : "(no card)", `(no company-car card: ${cancelled ? "off the road" : kindR(X, R)})`, regs);
    else if (!cancelled || u) check(c, "usage.benefit", ex.length ? ex.includes(sh) : sh === "(no sum)" && !!u, u ? sh : "(no card)", ex.join(" or ") || "(no sum, and why)", `list price ${[...new Set(cand.map(x => x.r.mehir))].join("/")}, on the road ${road}, ${kind || "no drive"}`);
    if (EYE2 && u && !cancelled && sh === "(no sum)") { const WY = ["ולכן אין כאן חישוב של שווי השימוש", "הרכב רשום כרכב ציבורי, והחישוב כאן הוא לרכב פרטי", "הרכב רשום כרכב מסחרי, והחישוב כאן הוא לרכב פרטי", "אין מספיק נתונים לחישוב שווי השימוש"], said = WY.filter(w => u.text.includes(w)).join(" + "), want = WY[imp ? 0 : pubUse ? 1 : /^M/.test(sdR(R)) ? 2 : 3];
      check(c, "usage.why", said === want, said || u.text.slice(0, 80), want, `${regs} type=${R.sug_degem || ""}`); }
    // whose a borrowed price or model row is: each note names the very row its figures come from
    const notes = cardsAll.flatMap(x => x.notes), named = re => notes.map(t => (t.match(re) || [])[1]).filter(Boolean).map(sp), pr = named(/מחיר המחירון (?:לפי|הוא של) (.+?)(?:, כי | הקרוב|\.$)/), md = named(/נתוני הדגם (?:במפרט|כאן) לפי (.+?)(?:, כי |, ולכן |\.$)/);
    const nP = [...new Set(cand.filter(x => !x.own).map(x => sp(rowAtR(x.r))))], nW = [...new Set(Ws.filter(w => Object.keys(w).length).map(w => sp(rowAtR(w))))];
    if (pr.length) check(c, "price.borrowed_row", pr.every(t => nP.includes(t)), pr.join(" | "), nP.join(" or ") || "(the car's own row)", "");
    if (md.length) check(c, "specs.borrowed_row", md.every(t => nW.some(x => t === x || t.startsWith(x + " (רכב "))), md.join(" | "), nW.join(" or "), ""); }
  // the next service: the interval's next multiple after the km of the last test
  { const nm = [R.tozeret_nm, R.kinuy_mishari, R.degem_nm].join(" "), typ = String(R.sug_rechev_nm || ""), biz = /משא|מסחרי|אוטובוס|מונית|טנדר/.test(typ) && !/פרטי/.test(typ) || /TRANSPORTER|CADDY|CRAFTER|AMAROK|טרנספורטר|קאדי|קראפטר|אמארוק/i.test(nm);
    const ex = biz || /^(heavy|inactive2)$/.test(X.primary) ? "" : /טויוטה/.test(R.tozeret_nm || "") ? ((HALF2 ? /לנד ?קרוזר|LAND[ -]*CR(?:UI|I|IU)SER|^טויוטה \S+ CRUISER|היילקס|HILUX|פרואייס|פרוייס|PROACE|סיטי|CITY/i : /לנד ?קרוזר|LAND ?CRUISER|היילקס|HILUX|פרואייס|פרוייס|PROACE|סיטי|CITY/i).test(nm) ? "10,000 ק״מ או חצי שנה" : "15,000 ק״מ או שנה") : /סקודה|סיאט|פולקס|אודי|קופרה/.test(R.tozeret_nm || "") ? "15,000 ק״מ או שנה" : null;
    const at = FX ? (cardOf(P, "overview", /^טיפול תקופתי$/) || {val: ""}).val : (((cardOf(P, "buy", /^מרווח טיפולים$/) || {text: ""}).text.match(/^כל ([\d,]+ ק״מ(?: או (?:חצי )?שנה)?)/) || [])[1] || "");
    if (ex !== null && !cancelled && (P.tabs.buy || FX)) check(c, "service.interval", at === ex, at || "(not said)", ex || "(not said: a commercial vehicle, or a register with no model code)", ""); }
  { const s = FX && !LOOK && cardOf(P, "overview", /^טיפול תקופתי$/), iv = s ? N(dig((s.val.match(/^([\d,]+) ק״מ/) || [])[1])) : 0, km = kmMine(R).km, m = s && s.text.match(/לפי הק״מ בטסט האחרון \(([\d,]+)\) הטיפול הבא הוא סביב ([\d,]+) ק״מ/);
    if (s) { const ex = iv && km ? `${fmt(km)}: ${fmt((Math.floor(km / iv) + 1) * iv)}` : ""; check(c, "service.next", (m ? `${m[1]}: ${m[2]}` : "") === ex, m ? `${m[1]}: ${m[2]}` : "(not said)", ex || "(not said)", `every ${s.val}`); } }
  if ((!FX || LOOK) && !cancelled) { const card = LOOK ? cardOf(P, "overview", /^טיפול תקופתי$/) : cardOf(P, "buy", /^מרווח טיפולים$/), txt = LOOK ? [card ? sp(card.text) : ""] : [sp(FC.text), card ? sp(card.text) : ""], km = kmMine(R).km, iv = N(dig((LOOK ? (card || {val: ""}).val.match(/^([\d,]+) ק״מ/) || [] : sp(FC.text).match(/טיפול תקופתי: כל ([\d,]+) ק״מ/) || (card ? sp(card.text) : "").match(/^כל ([\d,]+) ק״מ/) || [])[1])) || 0;
    // a car that drives less in the interval's months than the interval's km is told the time and not the km (25.12.2026: 7,000 km a year, and "the next service is around 45,000 km" was two years away)
    const kmY = kmMine(R).per || 0, wd = ((LOOK ? (card || {val: ""}).val.match(/ או (חצי שנה|שנתיים|שנה|\d+ חודשים)$/) || [] : sp(FC.text).match(/טיפול תקופתי: כל [\d,]+ ק״מ או (חצי שנה|שנתיים|שנה|\d+ חודשים)/) || (card ? sp(card.text) : "").match(/^כל [\d,]+ ק״מ או (חצי שנה|שנתיים|שנה|\d+ חודשים)/) || [])[1]) || "", mo = {"חצי שנה": 6, "שנה": 12, "שנתיים": 24}[wd] || parseInt(wd) || 0;
    const every = mo === 12 ? "פעם בשנה" : mo === 6 ? "פעם בחצי שנה" : mo === 24 ? "פעם בשנתיים" : `פעם ב-${mo} חודשים`, bySay = SLOW3 ? "כי הרכב נוסע כ-" : SLOW2 ? "כי הרכב נוסע רק" : "הזמן מגיע לפני הק״מ";
    const slow = EYE2 && iv && mo && kmY > 0 && kmY * mo / 12 < iv ? SLOW2 ? `טיפול ${every}, כי הרכב נוסע ${SLOW3 ? "" : "רק "}כ-${fmt(kmY)} ק״מ בשנה.` : `הרכב נוסע כ-${fmt(kmY)} ק״מ בשנה, ולכן הזמן מגיע לפני הק״מ: טיפול ${every}.` : "", byT = txt.filter(Boolean).filter(t => t.includes(bySay)), at0 = LOOK ? txt.filter(Boolean) : txt.filter(t => /מרווח|טיפול תקופתי|^כל [\d,]+ ק״מ/.test(t));
    if (EYE2 && iv) check(c, "service.by_time", slow ? at0.length > 0 && at0.every(t => t.includes(slow)) : !byT.length, byT.map(t => t.slice(Math.max(0, t.indexOf(bySay) - 40), t.indexOf(bySay) + 60)).join(" / ") || "(not said)", slow || "(not said: the km come first, or are not known)", `every ${fmt(iv)} km or ${mo || "?"} months, ${kmY || "?"} km a year`);
    if (EYE2 && iv) { const age = now.getFullYear() - y, want = age >= 15 ? `זה המרווח לדגמים של היום. לרכב בן ${age} המדויק כתוב בספר הרכב.` : "", got = at0.filter(t => t.includes("זה המרווח לדגמים של היום")); check(c, "service.old_car", want ? at0.length > 0 && at0.every(t => t.includes(want)) : !got.length, got.length ? got.map(t => (t.match(/לרכב בן \d+/) || ["said"])[0]).join(" / ") : "(not said)", want || "(not said: under 15 years)", `year=${R.shnat_yitzur || ""}`); }
    const said = txt.map(t => t.match(/לפי הק״מ בטסט האחרון \(([\d,]+)\), הטיפול (?:התקופתי )?הבא (?:הוא )?סביב ([\d,]+) ק״מ/)).filter(Boolean).map(m => `${m[1]}: ${m[2]}`), ex = iv && km && !slow ? `${fmt(km)}: ${fmt((Math.floor(km / iv) + 1) * iv)}` : "";
    if (iv || said.length) check(c, "service.next", ex ? said.length > 0 && said.every(x => x === ex) : !said.length, said.join(" / ") || "(not said)", ex || "(not said)", `every ${iv || "?"}`);
    // the km are those of the last test: by the car's own pace it may be past that service today (a car whose licence has lapsed may stand still: nothing is said). Within a week of driving both are right
    if (EYE3 && ex) { const t0 = toD(R.mivchan_acharon_dt), days = t0 ? (td - t0) / 864e5 : 0, nextKm = (Math.floor(km / iv) + 1) * iv, at1 = km + kmY / 365 * days, W = "לפי קצב הנסיעה של הרכב הוא כנראה כבר הגיע", at2 = txt.filter(t => t.includes(`הבא סביב ${fmt(nextKm)} ק״מ`) || t.includes(`הבא הוא סביב ${fmt(nextKm)} ק״מ`)), on = at2.filter(t => t.includes(W)).length, past = kmY > 0 && days > 0 && !inactive && at1 >= nextKm, edge = Math.abs(at1 - nextKm) <= kmY / 52;
      check(c, "service.passed", edge && !inactive ? on === 0 || on === at2.length : on === (past ? at2.length : 0), on ? "said" : "(not said)", past ? `said: about ${fmt(Math.round(at1 / 100) * 100)} km by now` : "(not said)", `${fmt(km)} km ${Math.round(days)} days ago, ${fmt(kmY)} a year, next ${fmt(nextKm)}`); } }
  // how the model holds, added up a second time from the monthly statistics' own rows (a model's versions together; below 100 cars, the car's own name alone)
  { const ms = cardOf(P, "buy", MS_T), raw = (P.raw || {}).ms, buy = P.tabs.buy;
    if (buy && raw && buy.ms && !cancelled) { const add = (rows, f) => rows.reduce((a, r) => a + f(r), 0), F = raw.fold, o = raw.own, big = add(F, r => r[0] + r[1]) >= 100, G = big ? F : o && o[0] + o[1] >= 100 ? [o] : [], n = add(G, r => r[0]), off = add(G, r => r[1]), kmR = G.filter(r => r[2] != null), kw = add(kmR, r => r[0]);
      const An = add(raw.all, r => r[0]), Ac = add(raw.all, r => r[1]), av = An ? {off: Ac / (An + Ac), rec: add(raw.all, r => r[4] * r[0]) / An} : null, share = off / (n + off), km = !kmR.length || y > kmLim(raw) ? 0 : kw ? (x => EYE2 ? Math.round(x / 100) * 100 : Math.round(x))(add(kmR, r => r[2] * r[0]) / kw) : 0, rec = n ? add(G, r => r[4] * r[0]) / n : 0;
      const pc = x => (x * 100).toFixed(x < .1 ? 1 : 0) + "%", d1 = x => x.toFixed(x < 10 ? 1 : 0), hzY = recYear((hzR.id ? hzR : {d: "2026-04-14"}).d), rate = !!av && n >= 100 && !recUnknown && !(hzY && y >= hzY);
      const vs = (x, a, se = 0) => Math.abs(x - a) <= Math.max(a * .1, 2 * se) ? 0 : x < a ? 1 : -1, w = av ? [vs(share, av.off, Math.sqrt(av.off * (1 - av.off) / (n + off))), ...(rate ? [(k => EYE && k < 0 && Math.round(rec * n / 1000) < 3 ? 0 : k)(vs(rec, av.rec, EYE ? 1000 * Math.sqrt(av.rec / 1000 * (1 - av.rec / 1000) / n) : 0))] : [])] : [], good = w.filter(x => x > 0).length, bad = w.filter(x => x < 0).length;
      const verdict = !av ? "" : good && bad ? "במדד אחד הדגם הזה טוב מהממוצע ובאחר פחות טוב." : good || bad ? (good + bad === w.length ? `הדגם הזה, בשנתון הזה, ${bad ? "פחות " : ""}טוב מהממוצע בכל המדדים.` : `בסך הכול הדגם הזה ${bad ? "פחות " : ""}טוב מהממוצע.`) : EYE3 ? "הדגם הזה, בשנתון הזה, לא שונה באופן ברור מהממוצע." : "הדגם הזה, בשנתון הזה, קרוב לממוצע.";
      const ex = !G.length ? "(no card)" : [`off the road ${pc(share)}${av ? ` beside ${pc(av.off)}` : ""}`, km ? `km ${fmt(km)}` : "", rate ? `recalls ${d1(rec)} beside ${d1(av.rec)}` : "", `${fmt(n + off)} cars of ${y}`].filter(Boolean).join(", "), t = ms ? ms.text : "";
      const a = t.match(/(?:רכבים שירדו מהכביש|ירדו מהכביש סופית):? ?([\d.]+%)(?:בממוצע לשנתון: ([\d.]+%))?/) || [], b = t.match(/ק״מ אופייני(?: לדגם,)? בטסט האחרון:? ?([\d,]+)/), r = t.match(/(?:ריקולים פתוחים לכל 1,000 רכבים|רכבים עם ריקול פתוח, מכל 1,000):? ?([\d.]+)בממוצע לשנתון: (\d+(?:\.\d+)?)/), s = t.match(/הנתונים של ([\d,]+) רכבים משנתון (\d{4})/) || [];
      const sh = !ms ? "(no card)" : [`off the road ${a[1]}${a[2] ? ` beside ${a[2]}` : ""}`, b ? `km ${b[1]}` : "", r ? `recalls ${r[1]} beside ${r[2]}` : "", `${s[1]} cars of ${s[2]}`].filter(Boolean).join(", ");
      check(c, "stats.figures", sh === ex, sh, ex, `${F.length} rows of the model, ${big ? "together" : "the own row alone"}`);
      // the new look: a word for each figure, "no clear difference" where chance may explain the gap (w: 1 under the average, -1 over it)
      if (LOOK && ms && G.length && av) { const wd = (x, a, k) => x === a ? "דומה לממוצע" : k > 0 ? "פחות מהממוצע" : k < 0 ? "יותר מהממוצע" : "בלי הבדל ברור", exW = [wd(pc(share), pc(av.off), w[0]), ...(rate ? [wd(d1(rec), d1(av.rec), w[1])] : [])].join(" / "), shW = ms.mst.filter(r => !/^ק״מ/.test(r.t)).map(r => r.w).join(" / "); check(c, "stats.verdict", shW === exW, shW || "(no words)", exW, w.join(" ")); }
      else if (ms && G.length) check(c, "stats.verdict", t.startsWith(verdict), t.slice(0, 70), verdict, w.join(" "));
      // more of this model off the road than the average is a question for the seller, only beside the red figure (the statistics may come after the question was drawn: then only a needless one counts)
      if (EYE2) { const on = LOOK ? buy.asks.includes("היו לרכב תאונות או תיקונים גדולים?") : buy.text.includes("מהדגם הזה, בשנתון הזה, ירדו מהכביש יותר רכבים מהממוצע."), red = G.length > 0 && w[0] < 0 && !(LOOK && (av && pc(share) === pc(av.off) || hold && hold.crash)); if (on || (P.tabs.overview || {}).ms) check(c, "stats.question", on === red, on ? "asked" : "(not asked)", red ? "asked: more off the road than the average" : "(not asked)", w.join(" ")); } } }
  // the new look: the questions for the seller, whole and in their order. Those about a recall and about the model are compared above, each beside its own figure
  if (LOOK && P.tabs.buy && !cancelled) { const dr = P.head.drive, bat = "עד מתי ועד כמה ק״מ יש אחריות יצרן על הסוללה?", A = P.tabs.buy.asks.filter(t => !/^(?:הרכב נכלל|הריקול הפתוח|קיבלת הודעה|היו לרכב תאונות) /.test(t));
    const ex = [/^(?:חשמלי|פלאג-אין)$/.test(dr) ? "יש דוח בדיקת בריאות סוללה? " + bat : dr === "היברידי" ? bat : "", ins.includes("הרכב רשום כעת על חברת השכרה") ? "כמה קילומטרים עשה הרכב בהשכרה, ויש תיעוד של כל הטיפולים?" : "",
      /^ביס לנהיגה/.test(firstR(R)) ? "עד מתי לימדו ברכב נהיגה, וכמה ק״מ היו לו אז?" : "", hold && hold.crash ? "מה נפגע בתאונה, ויש דוח שמאי וחשבוניות על התיקון?" : "", pubSaw ? "הרכב היה בעבר מונית או רכב ציבורי אחר?" : "",
      "אפשר לשלוח לי דוח עבר ביטוחי מ-InfoCar? מזמינים אותו באתר שלהם, ורק הבעלים יכול להזמין.", "יש ספר טיפולים או חשבוניות מהמוסך?", "הרכב רשום רק על שמך, ואין עליו שעבוד?", "אפשר לבדוק את הרכב במכון שאני אבחר?"].filter(Boolean);
    check(c, "buyer.asks", A.map(sp).join(" / ") === ex.map(sp).join(" / "), A.join(" / ") || "(no questions)", ex.join(" / "), `drive=${dr}`); }
  // the sentence of the picture a check is shared as, and of the PDF's cover, counted here from the findings: an open recall is never left out of it
  if (LOOK) { const f = FC, T0 = "מה עלה בבדיקה", LOST = "חלק מהנתונים לא נטענו כרגע", more = k => k === 1 ? "דבר אחד לברר" : `${k} דברים לברר`, st = (cardOf(P, "recalls", /הסדר פשרה/) || {stl: []}).stl.length, r = recUnknown ? 0 : openIds.length, tagged = (X.sets.tag || []).length > 0 || X.sets.tag === undefined || !!X.errs.tag;
    const wait = f.tells.some(x => x.line === "warn" || x.line === "unlisted" || x.k === "warn" && /לדגם$/.test(x.t) && /ריקול/.test(x.t)), LIC_W = /^(?:הטסט|הרישיון) לא בתוקף$|^לא ברור אם (?:הטסט|הרישיון) חודש$|^(?:הטסט|הטסט הראשון|חידוש הרישיון) מתקרב$/;
    const flags = f.tells.filter(x => (x.k === "bad" || x.k === "warn") && !x.line && !x.open && !x.fold && !LIC_W.test(x.t) && !/ריקול|הסדר|פשרה|פסקי? דין|שינוי מבנה|גפ״מ|תג חניה/.test(x.t)).length;
    const base = (LIC && (LIC.k !== "ok" || LIC.days <= 60) ? 1 : 0) + (r ? 1 : 0) + (wait ? 1 : 0) + (structR || flag("gapam_ind") ? 1 : 0) + flags;
    // the picture counts what it leaves out too (a possible benefit is the owner's own): the number of the page behind its link. With anything not loaded both say only that
    const say = cover => { const n = cover ? base + (!imp && st ? 1 : 0) : base && Math.max(base, f.flagged), rest = n - (r ? 1 : 0); if (cancelled) return [GONE];
      if (recUnknown || P.head.lost.length) return [LOST]; if (!n && !cover && st) return [T0];
      return r ? [(r === 1 ? "ריקול אחד פתוח" : `${r} ריקולים פתוחים`) + (rest ? `, ועוד ${more(rest)}` : "")] : rest ? [more(rest)] : ["לא עלה דבר לברר במאגרים שנבדקו", ...(P.head.lost.length ? ["לא עלה דבר לברר במאגרים שענו"] : []), ...(imp || tagged ? [T0] : [])]; };
    const sh = P.head.pics, okS = sh.length === 2 && say(false).includes(sh[0]) && say(true).includes(sh[1]);
    check(c, "share.say", okS, sh.join(" / ") || "(no sentence)", `${say(false)[0]} / ${say(true)[0]}`, `${base} to look into: ${ins.join(" | ").slice(0, 120)}`); }
  // "partial data" message: said when, and only when, the page lacks a register or a model list (its missing recall list has words of its own).
  // By now the page was opened again (the run's later looks), so one that still lacks a register that answers me is a finding by itself
  { const said = P.head.msgs.some(t => /חלק ממאגרי משרד התחבורה לא ענו/.test(t)), tells = P.head.lost.some(k => k !== "recall" && k !== "catalog"), miss = lacks(P, X).filter(k => k !== "catalog");
    check(c, "message.partial_data", !miss.length && said === tells, said ? "partial-data message shown" : "(none)", miss.length ? `a page with every register (it lacks ${miss.join(", ")}, which answered my reads)` : tells ? "message" : "(none)",
      `the page lacks ${P.head.lost.join(", ") || "nothing"}; my failed reads: ${Object.keys(X.errs).join(", ") || "none"}`);
    if (FX) { const off = P.head.tabs.filter(t => t !== "overview" && P.tabs[t] && P.tabs[t].lines.some(x => /^חלק ממאגרי משרד התחבורה לא ענו/.test(x)) !== said);
      check(c, "message.tab_lines", !off.length, off.map(t => `${t}: ${P.tabs[t].lines.join(" | ").slice(0, 60) || "(no line)"}`).join("; "), said ? "the partial-data line on every other tab" : "(no such line)", ""); } }
}

/* ---------- the monthly deep audit's snapshot (DEEP_OUT=<dir>, deep-audit.mjs) ----------
   One file per car for a second reader: what the page showed (the header and every tab's text), the rows it was read against and the
   mismatches the rules above found. Plate-free before it is written: the car's own plate, VIN and engine number are replaced in every
   string, the private fields are left out, and any plate-, VIN- or long-number-like run is masked. The folder is the runner's temp;
   nothing here is printed. */
const DEEP_OUT = process.env.DEEP_OUT || "";
const DEEP_RECALLS = new Map();   // case id -> the model recall rows that name this model, as compare() classes them
const REC_F = ["RECALL_ID", "TOZAR_TEUR", "DEGEM", "SHNAT_RECALL", "BUILD_BEGIN_A", "BUILD_END_A", "SUG_RECALL", "SUG_TAKALA", "TEUR_TAKALA", "OFEN_TIKUN"];
// the scrub is deep-audit.mjs's (one definition, tested there), loaded only for the deep audit, so the daily audit never depends on that file
const deepClean = DEEP_OUT ? (await import("./deep-audit.mjs")).deepClean : null;
function deepSnap(c, X, P, mis) {
  const R = X.R || {}, clean = deepClean([c.plate, R.misgeret, R.mispar_shilda, R.shilda, R.mispar_manoa]);
  const row = o => Object.fromEntries(Object.entries(o || {}).filter(([k, v]) => !PRIV.test(k) && !E(v)).map(([k, v]) => [k, clean(String(v).trim().slice(0, 120))]));
  const rows = (a, n) => (a || []).slice(0, n).map(row), cut = (t, n) => { t = clean(t); return t.length > n ? t.slice(0, n) + "…" : t; };
  const H = P.head, head = {title: H.title, sub: H.sub, pills: FX ? H.facts4.map(f => `${f.k}: ${f.v}`) : H.pills, banners: H.banners, msgs: H.msgs, line: H.line && {state: H.line.state, title: H.line.title, text: H.line.text}, tabs: H.tabs};
  const snap = {id: c.id, from: c.from, primary: X.primary, mains: X.mains, cancelled: !!X.cancelled, publicGone: !!X.gone, noTest: !!X.noTest, datesFrom: X.datesFrom || null,
    car: {maker: clean(sp(R.tozeret_nm)), model: clean(sp(R.kinuy_mishari || R.degem_nm)), year: clean(R.shnat_yitzur || "")},
    page: {head: JSON.parse(JSON.stringify(head, (k, v) => typeof v === "string" ? clean(v) : v)), tabs: Object.fromEntries(Object.entries(P.tabs).map(([k, t]) => [k, cut(t.read || t.text, 6000)]))},
    rows: {sets: Object.fromEntries(Object.entries(X.sets).filter(([, a]) => a && a.length).map(([k, a]) => [k, rows(a, 12)])), merged: row(R), wltp: rows(X.wltp, 2), price: rows(X.price, 6),
      activeOfModelYear: X.cohort ?? null, modelRecalls: DEEP_RECALLS.get(c.id) || [], unanswered: Object.keys(X.errs)},
    rules: mis.map(l => clean(l.replace(/^MISMATCH \S+ \S+ \| /, ""))).slice(0, 30)};
  // one last pass over every string, the recall rows included (their descriptions can hold part numbers and serial ranges)
  fs.writeFileSync(path.join(DEEP_OUT, c.id + ".json"), JSON.stringify(snap, (k, v) => (typeof v === "string" ? clean(v) : v)));
}

/* ---------- run ---------- */
console.log(`site-data-audit seed=${SEED} n=${NACT} rare=${NRARE} index.html ${Math.round(html.length / 1024)} KB, datasets ${SETS.length}`);
let cases = await sample();
console.log(`sampled ${cases.length} cases in ${Math.round((Date.now() - T0) / 1000)}s, ${reqN} requests`);
for (const c of cases) console.log(`SAMPLE ${c.id} ${mask(c.plate)} ${c.from} ${c.why}`);
try { await recallList(); console.log(`recall list: ${RECALL_LIST.length} rows`); } catch (e) { console.log("recall list failed: " + e.message); }
await startBrowser();
let audited = 0, skipped = [], infra = []; const CASE_MAKERS = new Set();
// A page can lack a register that answered me: one request that hung until the page's own limit (23.12.2026: 3 cars of 40 in a slow half hour at
// the ministry, another register each time; before that about one car in 300). The page says so and asks to try again in a minute, so that is
// what happens here before anything is compared: again a minute later, and once more after the other cars, at least three minutes on. A page
// that is whole then is judged like any other, and its earlier looks are only counted (the PARTIAL lines). A register the page never gets is
// judged as shown (lacks= in the CASE line): a fault of the page, or what people see now too
const LOOKS = {}, later = [], AGAIN = 1000 * Number(OPTS.again || 60), LAST = 1000 * Number(OPTS.last || 180);   // again=, last=: seconds before the second look and before the last
// the app's "the ministry does not answer" page after requests that failed in the browser (25.10.2026: 18 of 18 within a second, one car of 40):
// a network blip between the runner and the ministry, not something the app shows wrong. Opened again once; twice in a row it counts as refused,
// so many such cars still ring through "too few cars read"
const blip = P => !!P.edge && /לא עונים/.test(P.edge) && P.net.failed > 0;
const lacks = (P, X) => !P.head ? [] : P.head.lost.filter(k => k === "model" || (k === "catalog" ? !!X.catRec : !X.errs[k]));
// The ministry can answer an empty list for a car it holds, to me as to the page: it empties its registers and fills them again at night, and now and then one does so
// by day (25.12.2026, 03:20-03:40 UTC: the import register gave me no row of a car I had just drawn from it, and a model list no row of a model. The page had been given
// both, and 40 figures of 2 cars of 32 rang). So an empty answer is not taken as it is when the other side was given rows, nor from the very register the car was drawn from.
// me = the registers I ask again, at once and once more after the other cars; page = those for which the page is opened again, as for a register it says it lacks.
// An answer that is still the same on the last look is judged as it is: a page that asks the wrong question is found that way
const mineOf = (X, k) => k === "model.wltp" ? X.wltp : k === "model.price" ? X.price : X.sets[k];
const doubt = (c, X, P) => { const got = k => Math.max(P.net.rows[k] || 0, ((P.head || {}).got || {})[k] || 0), none = k => !!mineOf(X, k) && !mineOf(X, k).length;
  return {me: [...new Set([...SETS.map(s => s.key), "model.wltp", "model.price"].filter(k => got(k) && none(k)).concat(c.drawn && none(c.from) ? [c.from] : []))],
    page: Object.keys(P.net.rows).filter(k => !got(k) && (mineOf(X, k) || []).length)}; };
const regName = k => k === "tag" ? "other" : k;   // that a car has the disability tag is a personal fact: no line names that register for one car
const short = (c, P, X) => [...lacks(P, X), ...doubt(c, X, P).page.map(k => regName(k) + ":none")];
const again = (c, look, regs) => console.log(`AGAIN ${c.id} look=${look} regs=${regs.map(regName).join("+")}`);
const partial = (c, P, regs) => { const n = LOOKS[c.id] = (LOOKS[c.id] || 0) + 1; console.log(`PARTIAL ${c.id} look=${n} regs=${regs.join("+") || "?"} | ${Math.round(P.net.ms / 1000)}s/${P.net.n}req | ${P.net.fails.slice(0, 8).join("; ") || (P.edge ? P.edge.slice(0, 60) : "no failed request seen")}`); };
const act = cases.filter(c => c.from === "active"), rar = cases.filter(c => c.from !== "active"), order = [];
// the other registers' cars spread between the active ones, all before the last active ones, so the time limit never cuts a register out
const every = Math.max(1, Math.floor(act.length / (rar.length + 1)));
for (let i = 0, j = 0; i < act.length || j < rar.length; i++) { if (i < act.length) order.push(act[i]); if (j < rar.length && (i >= act.length || (i + 1) % every === 0)) order.push(rar[j++]); }
function judge(c, X, P) {
  const R = X.R;
  if (P.edge) { const ln = `CASE ${c.id} ${mask(c.plate)} ${X.primary || "-"} page: ${P.edge.slice(0, 90)} | after ${Math.round(P.net.ms / 1000)}s, app requests=${P.net.n} failed-in-browser=${P.net.failed} | in my reads: ${Object.entries(X.sets).filter(([, r]) => r.length).map(([k]) => k).join(",") || "nothing"} errs: ${Object.keys(X.errs).join(",") || "-"}`; console.log(ln);
    check(c, "page.result", !X.primary, P.edge.slice(0, 60), X.primary ? `the car (found in ${X.primary})` : "not found", `after ${Math.round(P.net.ms / 1000)}s, ${P.net.n} app requests, ${P.net.failed} failed in the browser`); audited++; return; }
  if (!E(R.tozeret_nm)) CASE_MAKERS.add(String(R.tozeret_nm).trim());
  const before = MIS.length;
  try { compare(c, X, P); } catch (e) { console.log(`CASE ${c.id} compare error: ${e.stack.split("\n").slice(0, 3).join(" / ")}`); }
  const still = lacks(P, X);
  if (DEEP_OUT && !still.length) try { deepSnap(c, X, P, MIS.slice(before)); } catch (e) { console.log(`CASE ${c.id} deep snapshot failed: ${String(e.message).slice(0, 80)}`); }
  audited++;
  console.log(`CASE ${c.id} ${mask(c.plate)} ${X.primary} ${Math.round(P.net.ms / 1000)}s/${P.net.n}req${P.net.failed ? "/" + P.net.failed + "failed" : ""} | ${sp(R.tozeret_nm)} ${sp(R.kinuy_mishari)} ${R.shnat_yitzur || ""} | fuel=${R.sug_delek_nm || ""} own=${R.baalut || ""} | owners=${(X.sets.owners || []).length} recalls=${(X.sets.recall || []).length} wltp=${(X.wltp || []).length} price=${(X.price || []).length} | errs=${Object.keys(X.errs).join(",") || "-"} app-errs=${P.head.errs.join(",") || "-"}${still.length ? " lacks=" + still.join(",") : ""} | mismatches=${MIS.length - before}${P.perr.length ? " | page errors: " + P.perr.join(" ; ") : ""} | t=${Math.round((Date.now() - T0) / 1000)}s`);
}
for (const c of order) {
  if (ONLY && !ONLY.has(c.id)) continue;
  if (Date.now() - T0 > BUDGET) { skipped.push(c.id); continue; }
  let P = await readPage(c.plate);
  if (P.net.bad.length) { LIMIT = Math.max(30, Math.round(LIMIT * 0.9)); console.log(`  ${c.id}: the ministry refused ${P.net.bad.length} of the app's ${P.net.n} requests (${[...new Set(P.net.bad)].join(",")}); cooling down 75s, limit now ${LIMIT}/min, opening it again`); cool(75000); P = await readPage(c.plate); }
  if (blip(P)) { console.log(`  ${c.id}: the app could not reach the ministry (${P.net.failed} of ${P.net.n} requests failed in the browser); opening it again in 30s`); cool(30000); P = await readPage(c.plate); }
  let X, me; try { X = await raw(c); if ((me = doubt(c, X, P).me).length) { again(c, 1, me); cool(AGAIN / 12); X = await raw(c, 1); } } catch (e) { console.log(`CASE ${c.id} ${mask(c.plate)} raw read failed: ${e.message}`); continue; }
  if (blip(P) && X.primary) { infra.push(c.id); console.log(`CASE ${c.id} ${mask(c.plate)} skipped: the app could not reach the ministry twice (${P.net.failed} of ${P.net.n} requests failed in the browser), while my reads did`); continue; }
  // 22.11 audit: my own register reads failed and found no car: an outage on both sides, not "the app says not found, and so do I"
  if (!X.primary && Object.keys(X.errs).length) { infra.push(c.id); console.log(`CASE ${c.id} ${mask(c.plate)} skipped: my reads failed too (${Object.keys(X.errs).join(", ")})`); continue; }
  if (P.net.bad.length) { infra.push(c.id); cool(60000); console.log(`CASE ${c.id} ${mask(c.plate)} skipped: the ministry refused ${P.net.bad.length} of the app's requests again`); continue; }
  let regs = short(c, P, X);
  if (regs.length) {
    partial(c, P, regs);
    // many cars in one run = the ministry is slow now: no minute's wait for each, they all come back after the other cars
    if (Object.keys(LOOKS).length <= 6) { cool(AGAIN); P = await readPage(c.plate); regs = short(c, P, X); if (P.edge || regs.length) partial(c, P, regs); }
    if (P.edge || regs.length) { later.push({c, X, t: Date.now()}); continue; }
  }
  if ((me = doubt(c, X, P).me).length) { again(c, 2, me); later.push({c, X, t: Date.now()}); continue; }
  judge(c, X, P);
}
for (const {c, X: X0, t} of later) {
  if (Date.now() - T0 > BUDGET) { skipped.push(c.id); continue; }
  if (t + LAST > Date.now()) cool(t + LAST - Date.now());
  const P = await readPage(c.plate);
  if (P.net.bad.length || blip(P)) { infra.push(c.id); if (P.net.bad.length) cool(60000); console.log(`CASE ${c.id} ${mask(c.plate)} skipped: on the last look ${P.net.bad.length ? `the ministry refused ${P.net.bad.length} of the app's requests` : "the app could not reach the ministry"}`); continue; }
  let X = X0, me = doubt(c, X, P).me;
  if (me.length) { try { X = await raw(c, 2); } catch {} me = doubt(c, X, P).me; }
  if (me.length) { again(c, 3, me);
    // a read of mine that keeps failing, or the register the car was drawn from that holds it no more, says nothing about the page
    const lost = me.filter(k => X.errs[k] || c.drawn && k === c.from); if (lost.length) { infra.push(c.id); console.log(`CASE ${c.id} ${mask(c.plate)} skipped: my own reads had no row of it three times (${lost.map(regName).join(", ")})`); continue; } }
  const regs = short(c, P, X); if (P.edge || regs.length) partial(c, P, regs);
  judge(c, X, P);
}
/* ---------- maker-name rules, over every maker name in the registers ----------
   The app decides a few things from the maker name alone (the shown make, the importer's recall page, the brand's resale tier,
   which settlements can apply). Each is computed by the app's own functions twice: on the register's name ("רנו טורקיה")
   and on the make the page shows ("רנו"). A difference means the factory country changed the answer. */
let MAKERS_OUT = [];
async function makersPass() {
  const names = new Map();
  for (const k of ["active", "inactive", "cancel"]) { const s = SET(k); if (!s) continue;
    try { const r = await search(s.id, {fields: "tozeret_nm", distinct: "true", limit: 1000}); for (const x of r.records) { const n = String(x.tozeret_nm || "").trim(); if (n && !names.has(n)) names.set(n, k); } }
    catch (e) { MAKERS_OUT.push(`makers ${k}: ${e.message}`); } }
  // "distinct" on data.gov.il returns only part of the values, so the model catalogue is read whole (one field) and the audited cars are added
  for (let off = 0; off < 200000; off += 20000) {
    try { const r = await search(MODEL.wltp, {fields: "tozeret_nm", limit: 20000, offset: off}); for (const x of r.records) { const n = String(x.tozeret_nm || "").trim(); if (n && !names.has(n)) names.set(n, "active"); } if (r.records.length < 20000) break; }
    catch (e) { MAKERS_OUT.push(`makers model list at ${off}: ${e.message}`); break; } }
  for (const n of CASE_MAKERS) if (!names.has(n)) names.set(n, "active");
  if (coolUntil > Date.now()) await sleep(coolUntil - Date.now());
  await slot(16);
  const page = await ctx.newPage();
  page.on("request", r => { if (/data\.gov\.il/.test(r.url())) HITS.push(Date.now()); });
  await page.goto(BASE, {waitUntil: "domcontentloaded", timeout: 30000});
  await page.waitForFunction(() => typeof SETTLEMENTS !== "undefined" && typeof makeName === "function", null, {timeout: 30000});
  await page.evaluate(async () => { if (typeof loadSettlements === "function") await loadSettlements(); });   // the list comes from settlements.json since 1.35
  const res = await page.evaluate(list => {
    const pickF = (...a) => a.find(x => x != null && String(x).trim() !== "") || "";
    const Dof = n => { const v = {tozeret_nm: n}; return {v, make: makeName(v), price: null, modelRecalls: [], pick: pickF}; };
    return list.map(n => { const D = Dof(n), S = Dof(D.make);
      const imp = x => { try { return importerRecall(x).name; } catch (e) { return "error " + e.message; } };
      const tier = x => { try { return brandTier(x, false).k; } catch (e) { return "error"; } };
      const stl = x => SETTLEMENTS.filter(s => s.mk.test(normS(typeof makerOnly === "function" ? makerOnly(x) : [x.v.tozeret_nm, x.make].join(" ")))).map(s => s.id);
      return {n, shown: D.make, impFull: imp(D), impShown: imp(S), tierFull: tier(D), tierShown: tier(S), stlFull: stl(D), stlShown: stl(S)}; });
  }, [...names.keys()]);
  const allIds = await page.evaluate(() => SETTLEMENTS.filter(s => !(new Date(s.until + "T23:59:59") < new Date())).map(s => [s.id, s.mk.source]));
  await page.close();
  const bad = [];
  for (const r of res) {
    const why = [];
    if (r.impFull !== r.impShown) why.push(`importer recall page "${r.impFull}" (for "${r.shown}" alone: "${r.impShown}")`);
    if (r.tierFull !== r.tierShown) why.push(`resale tier ${r.tierFull} (for "${r.shown}" alone: ${r.tierShown})`);
    const extra = r.stlFull.filter(x => !r.stlShown.includes(x)); if (extra.length) why.push(`settlements of another maker can apply: ${extra.join(",")}`);
    if (why.length) bad.push([r, why]);
  }
  for (const [r, why] of bad) { let n = "?"; try { n = await count(SET(names.get(r.n)).id, {tozeret_nm: r.n}); } catch {}
    MAKERS_OUT.push(`MAKER-RULE "${r.n}" (${names.get(r.n)}, ${n} cars) shown as "${r.shown}": ${why.join("; ")}`); }
  for (const [id, src] of allIds) { const hit = res.filter(r => r.stlFull.includes(id)).map(r => r.n);
    if (!hit.length) MAKERS_OUT.push(`SETTLE-MK ${id} /${src}/ matches no maker name in the registers, so it never shows`); }
  const multi = [...new Set(res.filter(r => /\s/.test(r.shown)).map(r => `"${r.n}" -> "${r.shown}"`))];
  MAKERS_OUT.push(`MAKER-NAMES ${res.length} names read; shown names that keep more than one word (${multi.length}): ${multi.join(", ")}`);
}
if (OPTS.makers !== "0") { try { await makersPass(); } catch (e) { MAKERS_OUT.push("makers pass failed: " + e.message); } }
await browser.close();
console.log(`\n===== SUMMARY: ${audited} cars audited, ${MIS.length} mismatches, ${reqN} requests by the harness (${throttled} refused and retried), ${Math.round((Date.now() - T0) / 60000)} min${skipped.length ? `, skipped for time: ${skipped.join(",")}` : ""}${infra.length ? `, skipped because the ministry refused the app: ${infra.join(",")}` : ""}`);
for (const [f, s] of Object.entries(STAT).sort()) console.log(`FIELD ${f.padEnd(28)} checked=${s.n} mismatched=${s.bad}${s.bad && !s.quiet ? " [" + s.cases.slice(0, 20).join(",") + "]" : ""}${s.quiet ? " (totals only)" : ""}`);
console.log("\n===== maker name -> shown make (count)"); for (const [k, n] of [...MAKEPAIRS].sort()) console.log(`MAKE ${k} (${n})`);
console.log("\n===== settlements shown"); for (const s of STLS) console.log("STL " + s);
console.log("\n===== model recall rows shown that only partly name the model"); for (const s of AMBIG) console.log("AMBIG " + s);
console.log("\n===== maker-name rules (every maker name in the registers)"); for (const s of MAKERS_OUT) console.log(s);
console.log("\n===== notes"); for (const s of NOTES) console.log("NOTE " + s);
