// Data truth, weekly: the facts the app's rules rest on, read from the Ministry of Transport's registers in full and held against fixed
// limits. The daily audit (site-data-truth.mjs) checks a sample of cars on screen; this checks the whole data for the conditions under which
// a correct rule would start giving wrong answers (measured 20.10.2026; each check says what it protects):
//   fresh    the active register's newest last-test date is at most 3 days old            (the test and licence lines read current data)
//   tests    tests recorded per day last week are at least half the usual rate            (test dates still arrive)
//   renewal  cars whose last test is after their licence end: at most 5,000 (1,082)       (the "renewal not in the data yet" state stays rare)
//   dates    active rows whose licence date is empty or not a date: at most 2,000         (the licence state reads real dates)
//   reuse    plates in the active register and in a cancel register: at most 100 (5)      (the app ranks registers; a reused number stays rare)
//   owners   active cars whose current owner type (register) is in none of the ownership log's records of its latest month: at most 0.5%
//            of the cars with a log (about 0.07%)                                           (the register is the current owner, the log the history)
//   km       tech rows (km at the last test) at least 2,000,000 (2,488,584), with km on at least 60% (70%)
//   hook     2008+ active cars with a towing hook fitted whose own-year model row says 0/0: at most 2,000 (461)   (the ban yields to the hook)
//   price    maker+code+type+year groups with more than one list price: at most 100 (0)  (the catalogue joins the price list and the counts by
//            maker|code|type|year; by maker+code+year alone 893 groups have two prices, a private and a commercial model under one code)
//   wltp     the largest maker+code group of model rows: at most 250 (16)                 (the app's live query reads 300 rows)
//   recalls  (plate, recall) pairs on several rows of the per-car recall list: at most 100 (0)
//   pubcancel public vehicles cancelled for good (bitul 2/3/5/6/8/M) that no cancel register lists: at most 50 (0 of 3,364)
//            (a cancel register outranks the public register, so such a vehicle reads as off the road)
//   instr    active private cars first on the road from 2013 on with an empty registration instruction: at most 30,000 (about 17,000, nearly all
//            former taxis and transport cars; the page calls such a car "may have been a taxi", index.html wasPublic)
//   first    a private car is first tested after three years, one that started in a leasing or rental fleet after two (regulation 273): of the
//            others at most 1% have a test at 14 to 33 months on the road (0.05%), at least 70% at 38 to 47 (88%), and of the fleet ones at
//            least 80% at 26 to 35 (98%)                                                    (the page and the phone's alerts say "licence", not "test")
//   words    a word or a code in a column that holds a short list of them, and is not on that list (register-words.json beside this file, read whole on
//            25.12.2026): none. A rule of the app may read such a vehicle wrongly: "M", a police order to destroy a vehicle, came in 10/2026 and
//            the page would have called it a stop for a while. What to do with one: see what the page says of such a vehicle, mend it, add the word
//   filled   such a column that the ministry stops filling: at least half of its usual share   (a rule that rests on an empty field, "former taxi")
//   lend     a plate in two registers where one lends the other its dates (moto + import, heavy + public) with another maker,
//            or (import) another model year: at most 50 (0 of 1,808 and 0 of 36,422)  (dates come from the same vehicle)
// Totals only, never a plate. out/invariants.json = this week's values, limits and verdicts; out/inv-history.json = the last 60 weeks
// (read back from the data-truth branch). One Telegram line through the alert router when a limit breaks (key truth:inv:<ids>, truth:inv-fail when the registers cannot be read); a run that reads them closes the open read failure, and one with every limit kept closes the breaks.
//   node data-invariants.mjs              read everything (about 40 min on a GitHub runner), write, alert
//   node data-invariants.mjs --selftest   offline: every check on small made-up registers
import fs from "node:fs";
import { msg, heError } from "./tg-text.mjs";
import { readHistory } from "./datasets.mjs";

const API = "https://data.gov.il/api/3/action/";
const ID = { active: "053cea08-09bc-40ec-8f7a-156f0677aff3", cancel: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", cancel2010: "4e6b9724-4c1e-43f0-909a-154d4cc4e046",
  cancel2000: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c", cont: "0866573c-40cd-4ca8-91d2-9dd2d7a492e5", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad",
  owners: "bb2355dc-9ec7-4f06-9c3f-3344672171da", recall: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", wltp: "142afde2-6228-49f9-8a29-9b6c3a0cbe40",
  price: "39f455bf-6db0-4926-859d-017f34eacbcb", moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790",
  public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140" };
const HISTORY_URL = "https://raw.githubusercontent.com/ddsabag/vehicle-app/data-truth/inv-history.json";
const LATEST_URL = "https://github.com/ddsabag/vehicle-app/blob/data-truth/invariants.json";
export const TOW_BAN_FROM = 2008;   // index.html: a 0/0 model row bans towing from this model year on
// id -> [Hebrew name for the alert, test(value) -> ok, limit as words]
export const CHECKS = {
  fresh:   ["תאריכי הטסט במאגר לא מתעדכנים", v => v <= 3, "עד 3 ימים"],
  tests:   ["נרשמו מעט מדי טסטים בשבוע האחרון", v => v >= 0.5, "לפחות מחצית מהקצב הרגיל"],
  renewal: ["רכבים רבים עברו טסט בלי חידוש רישיון במאגר", v => v <= 5000, "עד 5,000"],
  dates:   ["תאריכי רישיון חסרים או לא תקינים", v => v <= 2000, "עד 2,000"],
  reuse:   ["מספרי רכב במאגר הפעיל וגם במאגר שירד מהכביש", v => v <= 100, "עד 100"],
  owners:  ["סוג הבעלות הנוכחי לא תואם את היסטוריית הבעלויות", v => v <= 0.005, "עד 0.5%"],
  km:      ["נתוני הק״מ בטסט חסרים", v => v.rows >= 2e6 && v.share >= 0.6, "לפחות 2 מיליון שורות, 60% עם ק״מ"],
  hook:    ["וו גרירה רשום ברכבים שנתוני הדגם שלהם אוסרים גרירה", v => v <= 2000, "עד 2,000"],
  price:   ["דגם עם כמה מחירי מחירון באותה שנה", v => v <= 100, "עד 100"],
  wltp:    ["יותר מדי שורות לקוד דגם אחד", v => v <= 250, "עד 250"],
  recalls: ["כפילויות ברשימת הריקולים לפי רכב", v => v <= 100, "עד 100"],
  pubcancel: ["רכב ציבורי שבוטל לצמיתות ולא מופיע במאגר הרכבים שירדו מהכביש", v => v <= 50, "עד 50"],
  instr:   ["רכבים פרטיים מ-2013 בלי הוראת רישום, הסימן של מונית לשעבר", v => v <= 30000, "עד 30,000"],
  first:   ["מועד הטסט הראשון של רכב חדש", v => v.early <= 0.01 && v.late >= 0.7 && v.fleet >= 0.8, "טסט ראשון אחרי שלוש שנים, ובליסינג והשכרה אחרי שנתיים"],
  lend:    ["אותו מספר בשני מאגרים עם יצרן או שנת ייצור שונים", v => v <= 50, "עד 50"],
  words:   ["מילה או קוד חדשים במאגרים, שהאפליקציה עוד לא מכירה", v => !v.length, "אין"],
  filled:  ["עמודה שמשרד התחבורה הפסיק למלא", v => !v.length, "לפחות מחצית מהרגיל"],
};
// {register: {column: {filled: its share of rows with a value, words: [every one it held], or the name of a list several registers share ("kinds")}}}; few = fewer rows than
// this are not told: none is set, because the registers write these words from code tables and hold no slip of the pen in them (18 registers read whole, 25.12.2026)
const WORDS = JSON.parse(fs.readFileSync(new URL("./register-words.json", import.meta.url), "utf8")), listOf = (o, words) => typeof o.words === "string" ? words[o.words] : o.words;
// public register cancellation codes that end the vehicle's registration (the others, C/S deposit and A/B/Z/R police or safety patrol, are temporary)
export const PUB_FOR_GOOD = r => /^[23568M]$/.test(String(r.bitul_cd ?? "").trim()) || /בטול|אובדן|פרוק|העברה ל|השמדת/.test(String(r.bitul_nm || ""));

const T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const IO = { env: process.env, out: s => console.log(s), fetch: (u, o) => fetch(u, o), now: () => new Date() };
async function call(params, tries = 8) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await IO.fetch(API + "datastore_search?" + new URLSearchParams(params), { headers: { Accept: "application/json", "User-Agent": "luchit-data-truth/1.0" }, signal: AbortSignal.timeout(180000) });
      const j = await r.json(); if (j.success) return j.result; last = JSON.stringify(j.error || "").slice(0, 160);
    } catch (e) { last = e.message; }
    await new Promise(r => setTimeout(r, 5000 * (i + 1)));
  }
  throw new Error("failed " + last);
}
const PAGE = 32000;
// every row of a dataset, in _id order; a read that ends early is an error (no check runs on half a register). A short page is the end only
// when no row lies past it: the dataset's own total is no measure, since for the price list it is an estimate (130,885 on 24.10.2026, while
// every read ends at its 102,116 rows), and holding the read to it would fail the whole weekly check
async function scanLive(id, fields, onRows) {
  let total = 0;
  for (let off = 0; ; off += PAGE) {
    const r = await call({ resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields });
    onRows(r.records); total += r.records.length;
    if (r.records.length < PAGE) {
      const more = await call({ resource_id: id, limit: "1", offset: String(total), sort: "_id", fields: "_id" });
      if (more.records.length) throw new Error(`${id}: the read stopped after ${total} rows, and the dataset goes on`);
      break;
    }
  }
  if (!total) throw new Error(`${id}: the read returned no rows (the ministry reloads registers overnight), not checking an empty register`);   // 22.11 audit: 0 rows read as "0 problems"
  return total;
}

const E = v => v === null || v === undefined || String(v).trim() === "";
const N = v => Number(String(v ?? "").replace(/,/g, "").trim());
const plateOf = v => { const n = Number(String(v ?? "").replace(/\D/g, "")); return n > 0 ? n : null; };
const dayOf = s => { const m = String(s ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/); if (!m || +m[1] < 1950 || +m[2] < 1 || +m[2] > 12 || +m[3] < 1 || +m[3] > 31) return null; return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 864e5; };
// the ownership log and the register name owner types differently; company, leasing and rental are one family (the register and the log mix them)
const KIND = { private: 1, dealer: 2, fleet: 4, other: 8 };
export const kindOf = t => { t = String(t || ""); return /סוחר|יבואן/.test(t) ? KIND.dealer : /השכר|ליסינג|החכר|חכיר|חברה|חברת|תאגיד/.test(t) ? KIND.fleet : /פרטי/.test(t) ? KIND.private : KIND.other; };
const roadM = s => { const m = /^(\d{4})-(\d{1,2})/.exec(String(s ?? "")); return m && +m[1] > 1950 && +m[2] >= 1 && +m[2] <= 12 ? +m[1] * 12 + +m[2] - 1 : null; };   // the on-road month as a number of months
const hookOf = v => { const t = String(v || "").trim(); return t !== "" && !/^אין/.test(t); };
const ilToday = d => { const s = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d); return Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 864e5; };

// scan, with the short-list columns of that register read on the way: every word that is not on the list, and the share of rows that hold one
export function wordScan(scan, words = WORDS) {
  const found = { words: [], filled: [], read: 0 };
  return { found, async scan(id, fields, onRows) {
    const key = Object.keys(ID).find(k => ID[k] === id), cols = Object.entries(words[key] || {}).map(([c, o]) => ({ c, o, known: new Set(listOf(o, words)), n: 0, odd: new Map() })); let rows = 0;
    await scan(id, [...new Set([...fields.split(","), ...cols.map(x => x.c)])].join(","), list => { rows += list.length;
      for (const x of cols) for (const r of list) { if (E(r[x.c])) continue; x.n++; const w = String(r[x.c]).trim(); if (!x.known.has(w)) x.odd.set(w, (x.odd.get(w) || 0) + 1); }
      onRows(list); });
    for (const x of cols) { found.read++; const at = `${key}.${x.c}`, few = x.o.few || words.few || 1;
      for (const [w, n] of x.odd) if (n >= few) found.words.push({ at, w: w.slice(0, 40), n });
      if (rows && x.n / rows < x.o.filled / 2) found.filled.push({ at, now: Math.round(x.n / rows * 1000) / 1000, was: x.o.filled }); } } };
}

export async function measure(live, today, words = WORDS) {
  const v = {}, info = {}, W = wordScan(live, words), scan = W.scan;
  // model rows: towing per maker|code|type|year, the largest maker+code group
  const tow = new Map(), groups = new Map();
  await scan(ID.wltp, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,kosher_grira_im_blamim,kosher_grira_bli_blamim", rows => { for (const r of rows) {
    const g = `${N(r.tozeret_cd)}|${N(r.degem_cd)}`; groups.set(g, (groups.get(g) || 0) + 1);
    const zero = !(N(r.kosher_grira_im_blamim) > 0) && !(N(r.kosher_grira_bli_blamim) > 0) && !E(r.kosher_grira_im_blamim) && !E(r.kosher_grira_bli_blamim);
    tow.set(`${g}|${String(r.sug_degem || "").trim().toUpperCase()}|${N(r.shnat_yitzur)}`, zero ? 0 : 1);
  } });
  v.wltp = 0; for (const n of groups.values()) if (n > v.wltp) v.wltp = n;
  const prices = new Map();
  await scan(ID.price, "tozeret_cd,degem_cd,sug_degem,shnat_yitzur,mehir", rows => { for (const r of rows) { if (!(N(r.mehir) > 0)) continue; const k = `${N(r.tozeret_cd)}|${N(r.degem_cd)}|${String(r.sug_degem || "").trim().toUpperCase()}|${N(r.shnat_yitzur)}`; (prices.get(k) || prices.set(k, new Set()).get(k)).add(N(r.mehir)); } });
  v.price = [...prices.values()].filter(s => s.size > 1).length;
  // per-car recall list: duplicate pairs
  const pairs = new Set(); let dup = 0;
  await scan(ID.recall, "MISPAR_RECHEV,RECALL_ID", rows => { for (const r of rows) { const k = `${plateOf(r.MISPAR_RECHEV)}|${N(r.RECALL_ID)}`; if (pairs.has(k)) dup++; else pairs.add(k); } });
  v.recalls = dup; pairs.clear();
  // towing hook per plate (cont), then the active register
  const hooked = new Set();
  await scan(ID.cont, "mispar_rechev,grira_nm", rows => { for (const r of rows) if (hookOf(r.grira_nm)) { const p = plateOf(r.mispar_rechev); if (p) hooked.add(p); } });
  const own = new Map();   // plate -> the register's owner kind
  let fresh = -Infinity, renewal = 0, dates = 0, hook = 0, cars = 0, instr = 0; const perDay = new Map(), young = new Map();   // young: plate -> +-months on the road (minus = no test yet), for "first"
  const T0D = new Date(today * 864e5), nowM = T0D.getUTCFullYear() * 12 + T0D.getUTCMonth();
  await scan(ID.active, "mispar_rechev,tokef_dt,mivchan_acharon_dt,baalut,tozeret_cd,degem_cd,sug_degem,shnat_yitzur,moed_aliya_lakvish,horaat_rishum", rows => { for (const r of rows) {
    cars++; const p = plateOf(r.mispar_rechev), e = dayOf(r.tokef_dt), t = dayOf(r.mivchan_acharon_dt), road = roadM(r.moed_aliya_lakvish);
    if (road !== null && String(r.sug_degem || "").trim().toUpperCase() === "P") {
      if (road >= 2013 * 12 && E(r.horaat_rishum)) instr++;
      // the register writes the day of registration as the "last test" of a car that had none: a test is one from the third month on
      const age = nowM - road; if (p && age >= 14 && age <= 47) young.set(p, t !== null && t > Date.UTC(Math.floor(road / 12), road % 12 + 3, 1) / 864e5 ? age : -age);
    }
    if (e === null) dates++;
    if (t !== null) { if (t <= today) fresh = Math.max(fresh, t); if (t >= today - 63) perDay.set(t, (perDay.get(t) || 0) + 1); if (e !== null && t > e) renewal++; }
    if (p) { own.set(p, kindOf(r.baalut)); if (hooked.has(p) && N(r.shnat_yitzur) >= TOW_BAN_FROM && tow.get(`${N(r.tozeret_cd)}|${N(r.degem_cd)}|${String(r.sug_degem || "").trim().toUpperCase()}|${N(r.shnat_yitzur)}`) === 0) hook++; }
  } });
  hooked.clear();
  v.fresh = fresh === -Infinity ? 999 : today - fresh;
  const sumDays = (a, b) => { let s = 0; for (let d = a; d <= b; d++) s += perDay.get(d) || 0; return s; };
  const week = sumDays(today - 8, today - 2) / 7, usual = sumDays(today - 63, today - 9) / 55;
  v.tests = usual > 0 ? Math.round(week / usual * 100) / 100 : 0;
  v.renewal = renewal; v.dates = dates; v.hook = hook; v.instr = instr; info.activeCars = cars; info.testsPerDayLastWeek = Math.round(week); info.testsPerDayUsual = Math.round(usual);
  // the public and import registers: who lends dates to whom, and which public vehicles were cancelled for good
  const pub = new Map(), imp = new Map();   // plate -> maker (public, 0 when cancelled for good) / maker|year (import)
  await scan(ID.public, "mispar_rechev,bitul_cd,bitul_nm,tozeret_cd", rows => { for (const r of rows) { const p = plateOf(r.mispar_rechev); if (p) pub.set(p, PUB_FOR_GOOD(r) ? 0 : N(r.tozeret_cd)); } });
  await scan(ID.import, "mispar_rechev,tozeret_cd,shnat_yitzur", rows => { for (const r of rows) { const p = plateOf(r.mispar_rechev); if (p) imp.set(p, `${N(r.tozeret_cd)}|${N(r.shnat_yitzur)}`); } });
  // plates in active and in a cancel register (the number reused, or a register that did not drop a car); public vehicles cancelled for good that a cancel register lists
  let reuse = 0; const listed = new Set();
  for (const k of ["cancel", "cancel2010", "cancel2000"]) await scan(ID[k], "mispar_rechev", rows => { for (const r of rows) { const p = plateOf(r.mispar_rechev); if (own.has(p)) reuse++; if (pub.get(p) === 0) listed.add(p); } });
  v.reuse = reuse;
  let forGood = 0; for (const m of pub.values()) if (m === 0) forGood++;
  v.pubcancel = forGood - listed.size; info.publicCancelledForGood = forGood; listed.clear();
  // the registers that lend dates: moto takes them from import, heavy from public (index.html), so both rows must be the same vehicle
  let lend = 0, motoImport = 0, heavyPublic = 0;
  await scan(ID.moto, "mispar_rechev,tozeret_cd,shnat_yitzur", rows => { for (const r of rows) { const x = imp.get(plateOf(r.mispar_rechev)); if (x === undefined) continue; motoImport++; if (x !== `${N(r.tozeret_cd)}|${N(r.shnat_yitzur)}`) lend++; } });
  await scan(ID.heavy, "mispar_rechev,tozeret_cd", rows => { for (const r of rows) { const x = pub.get(plateOf(r.mispar_rechev)); if (!x) continue; heavyPublic++; if (x !== N(r.tozeret_cd)) lend++; } });
  v.lend = lend; info.motoInImport = motoImport; info.heavyInPublic = heavyPublic; pub.clear(); imp.clear();
  // the ownership log's latest month per active plate: which owner kinds it holds
  const last = new Map();   // plate -> month * 16 + kinds
  await scan(ID.owners, "mispar_rechev,baalut_dt,baalut", rows => { for (const r of rows) {
    const p = plateOf(r.mispar_rechev); if (!own.has(p)) continue; const m = N(r.baalut_dt); if (!(m > 190000)) continue;
    const cur = last.get(p), cm = cur === undefined ? -1 : Math.floor(cur / 16);
    if (m > cm) last.set(p, m * 16 + kindOf(r.baalut)); else if (m === cm) last.set(p, cur | kindOf(r.baalut));
  } });
  let withLog = 0, off = 0;
  for (const [p, x] of last) { withLog++; const k = own.get(p); if (k !== KIND.other && !((x % 16) & k)) off++; }
  v.owners = withLog ? Math.round(off / withLog * 1e5) / 1e5 : 0; info.carsWithOwnershipLog = withLog; info.ownerTypeNotInLatestMonth = off;
  own.clear(); last.clear();
  // km at the last test
  let techRows = 0, withKm = 0; const G = { early: [0, 0], late: [0, 0], fleet: [0, 0] };
  await scan(ID.tech, "mispar_rechev,kilometer_test_aharon,mkoriut_nm", rows => { for (const r of rows) { techRows++; if (N(r.kilometer_test_aharon) > 0) withKm++;
    const a = young.get(plateOf(r.mispar_rechev)); if (a === undefined) continue; const m = Math.abs(a), fleet = /השכר|החכר/.test(String(r.mkoriut_nm || ""));
    const g = fleet ? m >= 26 && m <= 35 && G.fleet : m <= 33 ? G.early : m >= 38 && G.late; if (g) { g[1]++; if (a > 0) g[0]++; } } });
  const share = (g, none) => g[1] ? Math.round(g[0] / g[1] * 1e4) / 1e4 : none;   // an empty group breaks nothing: "km" tells of a register without rows
  v.first = { early: share(G.early, 0), late: share(G.late, 1), fleet: share(G.fleet, 1) }; info.firstTestCars = { early: G.early[1], late: G.late[1], fleet: G.fleet[1] }; young.clear();
  v.km = { rows: techRows, share: techRows ? Math.round(withKm / techRows * 1000) / 1000 : 0 };
  v.words = W.found.words.sort((a, b) => b.n - a.n); v.filled = W.found.filled; info.wordColumns = W.found.read;
  return { v, info };
}

export function judge(v) { return Object.entries(CHECKS).map(([id, [he, ok, limit]]) => ({ id, he, value: v[id], limit, ok: v[id] === undefined ? null : !!ok(v[id]) })); }
export function message(res, day) {
  const bad = res.filter(r => r.ok === false);
  if (!bad.length) return null;
  const pc = x => `${Math.round(x * 1000) / 10}%`;
  const some = (list, f) => list.slice(0, 4).map(f).join(", ") + (list.length > 4 ? ` ועוד ${list.length - 4}` : "");
  const val = r => r.id === "words" ? some(r.value, x => `«${x.w}» ${x.n === 1 ? "בשורה אחת" : `ב-${x.n.toLocaleString("en-US")} שורות`} (${x.at})`) : r.id === "filled" ? some(r.value, x => `${x.at}: ${pc(x.now)} במקום ${pc(x.was)}`) : r.id === "first" ? `${pc(r.value.early)} כבר נבדקו לפני הזמן, ${pc(r.value.late)} נבדקו אחרי שלוש שנים, ${pc(r.value.fleet)} בליסינג ובהשכרה אחרי שנתיים` : typeof r.value === "object" ? `${r.value.rows.toLocaleString("en-US")} שורות, ${Math.round(r.value.share * 100)}% עם ק״מ` : r.id === "owners" ? `${(r.value * 100).toFixed(2)}%` : r.id === "tests" ? `${Math.round(r.value * 100)}% מהקצב הרגיל` : Number(r.value).toLocaleString("en-US");
  return { key: "truth:inv:" + bad.map(r => r.id).join("+"),
    text: msg({ kind: "today", area: "data", title: "הבדיקה השבועית מצאה שינוי במאגרי משרד התחבורה",
      text: `בבדיקה של ${day} נמצא שינוי שיכול להטעות את האפליקציה:\n${bad.map(r => `• ${r.he}: ${val(r)} (הגבול: ${r.limit})`).join("\n")}\nהאפליקציה ממשיכה לעבוד.`,
      what: "כלום. זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\", ועדכון יגיע כשזה מטופל.", raw: bad.map(r => `${r.id}=${JSON.stringify(r.value)}`).join(", ") }) };
}
export const addWeek = (hist, e) => { const w = (hist && Array.isArray(hist.weeks) ? hist.weeks : []).filter(x => x.d !== e.d); w.push(e); w.sort((a, b) => a.d < b.d ? -1 : 1); return { v: 1, weeks: w.slice(-60) }; };

async function telegram(text) {
  try { const r = await IO.fetch(`https://api.telegram.org/bot${IO.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: IO.env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }), signal: AbortSignal.timeout(20000) }); IO.out(`telegram ${r.status}`); return r.ok; }
  catch (e) { IO.out(`telegram failed: ${e.message}`); return false; }
}
// a read that worked closes the open read failure; a week with every limit kept closes the open breaks too (the router tells it once)
async function closeOpen(prefixes) {
  if (IO.env.DRY_RUN === "1") return;
  try { const n = await (await import("./alert.mjs")).resolve(prefixes); if (n) IO.out(`closed ${n} alert(s)`); } catch { /* the morning ledger still lists it */ }
}
async function send(m, links) {
  if (IO.env.DRY_RUN === "1" || !IO.env.TELEGRAM_BOT_TOKEN || !IO.env.TELEGRAM_CHAT_ID) { IO.out(`(no message sent: ${IO.env.DRY_RUN === "1" ? "dry run" : "no Telegram secrets"})\n${m.key}\n${m.text}`); return true; }
  let router = null; try { router = await import("./alert.mjs"); } catch { /* legacy below */ }
  const r = router ? await router.alert("day", m.key, m.text, links, { today: "loud", legacy: () => telegram(m.text) }) : { delivered: await telegram(m.text) };
  return !!(r && r.delivered);
}

async function main() {
  const now = IO.now(), today = ilToday(now), day = new Date(today * 864e5).toISOString().slice(0, 10);
  log(`data invariants ${day}: reading the registers in full`);
  let got;
  try { got = await measure(scanLive, today); }
  catch (e) { log("read failed: " + e.message); return (await send({ key: "truth:inv-fail", text: msg({ kind: "today", area: "data", title: "הבדיקה השבועית של מאגרי משרד התחבורה לא הצליחה לקרוא את המאגרים",
    text: `${heError(e.message).split("\n<blockquote")[0]} הבדיקה של ${day} לא רצה, והאפליקציה עצמה לא נפגעה.`, what: "כלום. אם זה חוזר, זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\".", raw: e.message }) }, [IO.env.RUN_URL].filter(Boolean))) ? 0 : 1; }
  const res = judge(got.v);
  for (const r of res) IO.out(`${r.ok ? "ok  " : "FAIL"} ${r.id.padEnd(8)} ${JSON.stringify(r.value)} (limit ${r.limit})`);
  IO.out("info " + JSON.stringify(got.info));
  fs.mkdirSync("out", { recursive: true });
  fs.writeFileSync("out/invariants.json", JSON.stringify({ v: 1, d: day, checks: res, info: got.info }, null, 1));
  const hist = await readHistory(IO.env.HISTORY_URL || HISTORY_URL, u => IO.fetch(u, { signal: AbortSignal.timeout(20000) }));
  if (hist === undefined) IO.out("inv-history.json could not be read: it stays as it is, without this week");
  else fs.writeFileSync("out/inv-history.json", JSON.stringify(addWeek(hist, { d: day, v: got.v, info: got.info })));
  const m = message(res, day);
  await closeOpen(m ? ["truth:inv-fail"] : ["truth:inv"]);
  if (!m) { log("every invariant holds"); return 0; }
  return (await send(m, [IO.env.RUN_URL, LATEST_URL].filter(Boolean))) ? 0 : 1;
}

async function selftest() {
  const ok = (c, m) => { if (!c) { console.log("FAIL " + m); process.exitCode = 1; } else console.log("ok   " + m); };
  const today = Date.UTC(2026, 9, 20) / 864e5, iso = d => new Date(d * 864e5).toISOString().slice(0, 10);
  const A = [], O = [], C = [], T = [];
  // 60 days of tests, 10 a day; 3 cars tested after their licence end; one empty licence date; one hook against a 0/0 2015 row
  for (let d = 1; d <= 63; d++) for (let i = 0; i < 10; i++) { const p = d * 100 + i; A.push({ mispar_rechev: p, tokef_dt: iso(today + 300), mivchan_acharon_dt: iso(today - d), baalut: "פרטי", tozeret_cd: 1, degem_cd: 1, sug_degem: "P", shnat_yitzur: 2019 }); }
  for (let i = 0; i < 3; i++) A[i].tokef_dt = iso(today - 40);
  A[5].tokef_dt = "0000-00-00T00:00:00";
  A[6].shnat_yitzur = 2015; C.push({ mispar_rechev: A[6].mispar_rechev, grira_nm: "וו גרירה קבוע" }, { mispar_rechev: A[7].mispar_rechev, grira_nm: "אין וו גרירה" });
  // ownership: a dealer and a private owner in the latest month of a private car (fine), a leasing car whose log ends with a private owner (off)
  O.push({ mispar_rechev: A[10].mispar_rechev, baalut_dt: 202501, baalut: "סוחר" }, { mispar_rechev: A[10].mispar_rechev, baalut_dt: 202501, baalut: "פרטי" }, { mispar_rechev: A[10].mispar_rechev, baalut_dt: 202402, baalut: "פרטי" });
  A[11].baalut = "ליסינג"; O.push({ mispar_rechev: A[11].mispar_rechev, baalut_dt: 202301, baalut: "החכר" }, { mispar_rechev: A[11].mispar_rechev, baalut_dt: 202406, baalut: "פרטי" });
  for (let i = 0; i < 10; i++) T.push({ kilometer_test_aharon: i < 7 ? 1000 : 0 });
  // new cars (the test day is 20.10.2026): 24 months on the road and not tested (the register writes the registration day), 40 and tested, a leasing one tested at 30; the empty
  // instruction of a car of 2019 counts, of 2012 and of a commercial one does not
  const N1 = (p, road, test, o) => { A.push({ mispar_rechev: p, tokef_dt: iso(today + 100), mivchan_acharon_dt: test, baalut: "פרטי", tozeret_cd: 1, degem_cd: 1, sug_degem: "P", shnat_yitzur: 2019, moed_aliya_lakvish: road, horaat_rishum: 1, ...o }); };
  const nT = p => { T.push({ mispar_rechev: p, kilometer_test_aharon: 5, mkoriut_nm: p === 8003 ? "החכר" : "" }); };
  N1(8001, "2024-10", "2024-10-09"); N1(8002, "2023-6", "2026-06-20"); N1(8003, "2024-4", "2026-04-15"); [8001, 8002, 8003].forEach(nT);
  N1(8004, "2019-6", "2026-06-20", { horaat_rishum: null }); N1(8005, "2012-6", "2026-06-20", { horaat_rishum: "" }); N1(8006, "2019-6", "2026-06-20", { horaat_rishum: null, sug_degem: "M" });
  const D = { [ID.active]: A, [ID.owners]: O, [ID.cont]: C, [ID.tech]: T, [ID.recall]: [{ MISPAR_RECHEV: 5, RECALL_ID: 9 }, { MISPAR_RECHEV: "5", RECALL_ID: 9 }],
    [ID.wltp]: [{ tozeret_cd: 1, degem_cd: 1, sug_degem: "P", shnat_yitzur: 2015, kosher_grira_im_blamim: 0, kosher_grira_bli_blamim: 0 }, { tozeret_cd: 1, degem_cd: 1, sug_degem: "P", shnat_yitzur: 2019, kosher_grira_im_blamim: 1500, kosher_grira_bli_blamim: 750 }],
    // two prices for one maker, code and year (counts); a private and a commercial model under one code, each with its price (fine)
    [ID.price]: [{ tozeret_cd: 1, degem_cd: 1, shnat_yitzur: 2019, mehir: 100000 }, { tozeret_cd: 1, degem_cd: 1, shnat_yitzur: 2019, mehir: 120000 },
      { tozeret_cd: 2, degem_cd: 5, sug_degem: "P", shnat_yitzur: 2015, mehir: 102950 }, { tozeret_cd: 2, degem_cd: 5, sug_degem: "M", shnat_yitzur: 2015, mehir: 79950 }],
    [ID.cancel]: [{ mispar_rechev: A[20].mispar_rechev }, { mispar_rechev: 9001 }], [ID.cancel2010]: [{ mispar_rechev: "00000001" }], [ID.cancel2000]: [],
    // public: 9001 scrapped and listed in cancel (fine), 9002 total loss and listed nowhere (counts), 9003 deposited (temporary, fine), 9004 a bus of maker 7
    [ID.public]: [{ mispar_rechev: 9001, bitul_cd: "3", bitul_nm: "פרוק", tozeret_cd: 5 }, { mispar_rechev: 9002, bitul_cd: "8", bitul_nm: "אובדן גמור", tozeret_cd: 5 },
      { mispar_rechev: 9003, bitul_cd: "C", bitul_nm: "הפקדה", tozeret_cd: 5 }, { mispar_rechev: 9004, bitul_cd: "0", bitul_nm: "לא מבוטל", tozeret_cd: 7 }],
    // moto 9101 matches its import row; moto 9102 has another model year; heavy 9004 has another maker than its public row; heavy 9001 is ignored (cancelled for good)
    [ID.import]: [{ mispar_rechev: 9101, tozeret_cd: 3, shnat_yitzur: 2018 }, { mispar_rechev: 9102, tozeret_cd: 3, shnat_yitzur: 2018 }],
    [ID.moto]: [{ mispar_rechev: 9101, tozeret_cd: 3, shnat_yitzur: 2018 }, { mispar_rechev: 9102, tozeret_cd: 3, shnat_yitzur: 2019 }, { mispar_rechev: 9200, tozeret_cd: 3, shnat_yitzur: 2019 }],
    [ID.heavy]: [{ mispar_rechev: 9004, tozeret_cd: 8 }, { mispar_rechev: 9001, tozeret_cd: 9 }] };
  const fake = async (id, fields, onRows) => { onRows(D[id] || []); return (D[id] || []).length; };
  // the short lists of this small world: a code nobody saw (9002's "8") and a leasing owner the register spells another way are new; the instruction column was full once
  const { v, info } = await measure(fake, today, { public: { bitul_cd: { filled: 1, words: ["0", "3", "8", "C"] } }, active: { baalut: { filled: 1, words: ["פרטי", "ליסינג"] } } });
  { const odd = await measure(fake, today, { few: 2, public: { bitul_cd: { filled: 1, few: 1, words: ["0", "3", "C"] } }, active: { baalut: { filled: 1, words: ["פרטי"] }, sug_degem: { filled: 1, words: ["P"] }, horaat_rishum: { filled: 0.9, words: ["1"] } }, tech: { mkoriut_nm: { filled: 0.07, words: ["החכר"] } } });
    ok(v.words.length === 0 && v.filled.length === 0 && info.wordColumns === 2, "words: nothing new when every word is on the list");
    ok(JSON.stringify(odd.v.words) === JSON.stringify([{ at: "public.bitul_cd", w: "8", n: 1 }]), "words: a new code rings, a single slip of the pen in a register of words does not (" + JSON.stringify(odd.v.words) + ")");
    ok(odd.v.filled.length === 1 && odd.v.filled[0].at === "active.horaat_rishum" && odd.info.wordColumns === 5, "filled: a column the ministry stopped filling rings, one that was always nearly empty does not (" + JSON.stringify(odd.v.filled) + ")");
    const m = message(judge({ ...v, words: odd.v.words, filled: odd.v.filled }), "x");
    ok(/words\+filled$/.test(m.key) && m.text.includes("«8» בשורה אחת (public.bitul_cd)") && m.text.includes("active.horaat_rishum: ") && m.text.includes("במקום 90%"), "words and filled: the message names the word, its rows and its column"); }
  { const real = Object.keys(WORDS).filter(k => ID[k]), cols = real.flatMap(k => Object.values(WORDS[k])), clean = l => Array.isArray(l) && l.length > 1 && l.every(w => w && w === w.trim()) && new Set(l).size === l.length;
    ok(real.length > 3 && cols.every(c => clean(listOf(c, WORDS)) && c.filled > 0 && c.filled <= 1), "register-words.json: " + cols.length + " columns of " + real.length + " registers, each with its words, once each, and its share");
    const kin = await measure(fake, today, { kinds: ["0", "3", "8"], public: { bitul_cd: { filled: 1, words: "kinds" } } }); ok(JSON.stringify(kin.v.words) === JSON.stringify([{ at: "public.bitul_cd", w: "C", n: 1 }]), "words: a list that several registers share is read by its name (" + JSON.stringify(kin.v.words) + ")");
    // the codes that end a vehicle's registration are written here, on the page and in the reader: a code that is on the list and in none of the two groups is a rule that was forgotten
    const codes = WORDS.public.bitul_cd.words.filter(c => c !== "0"), good = codes.filter(c => PUB_FOR_GOOD({ bitul_cd: c })), page = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
    ok(good.sort().join("") === "23568M" && codes.length === 12 && page.includes('/^[23568]$/.test(cd)') && page.includes('cd === "M"'), "the final cancellation codes: " + good.join(",") + " of " + codes.length); }
  try { const { label } = await import("./alert.mjs"); const he = label("truth:inv:" + Object.keys(CHECKS).join("+")).he; ok(!Object.keys(CHECKS).some(id => he.split(/[\s,:]+/).includes(id)), "every check has its Hebrew name in alert.mjs: " + he.slice(0, 60)); }
  catch (e) { ok(false, "alert.mjs labels: " + e.message); }
  ok(v.fresh === 1, "fresh: newest test yesterday -> 1 day (" + v.fresh + ")");
  ok(v.tests === 1, "tests: the same rate as usual (" + v.tests + ")");
  ok(v.renewal === 3, "renewal: 3 cars tested after their licence end (" + v.renewal + ")");
  ok(v.dates === 1, "dates: the zero date counts as not a date (" + v.dates + ")");
  ok(v.hook === 1, "hook: a fitted hook on a 2015 car whose own-year row is 0/0 (" + v.hook + ")");
  ok(v.reuse === 1, "reuse: one active plate in a cancel register (" + v.reuse + ")");
  ok(info.carsWithOwnershipLog === 2 && info.ownerTypeNotInLatestMonth === 1, "owners: same-month dealer+private is fine, leasing car with a private latest month is off");
  ok(v.km.rows === 13 && v.km.share === 0.769, "km: rows and share with km");
  ok(v.instr === 1, "instr: a private car of 2019 with no instruction; one of 2012 and a commercial one do not count (" + v.instr + ")");
  ok(v.first.early === 0 && v.first.late === 1 && v.first.fleet === 1 && info.firstTestCars.early === 1 && info.firstTestCars.fleet === 1, "first: not tested at 24 months, tested at 40, a leasing one at 30 (" + JSON.stringify(v.first) + ")");
  { const bad = o => judge({ ...v, ...o }).filter(r => r.ok === false && /^(instr|first)$/.test(r.id)).map(r => r.id).join();
    ok(bad({}) === "", "this small register keeps both limits");
    ok(bad({ instr: 800000 }) === "instr", "a column the ministry stops filling rings");
    ok(bad({ first: { early: 0.4, late: 0.9, fleet: 0.98 } }) === "first" && bad({ first: { early: 0, late: 0.88, fleet: 0.3 } }) === "first" && bad({ first: { early: 0, late: 0.3, fleet: 0.98 } }) === "first", "a first test that comes earlier, or later, rings"); }
  ok(v.price === 1 && v.wltp === 2 && v.recalls === 1, "price groups (a private and a commercial model under one code are two), largest code group, duplicate recall pairs (" + v.price + ")");
  ok(v.pubcancel === 1 && info.publicCancelledForGood === 2, "pubcancel: a total loss no cancel register lists; a deposit is temporary (" + v.pubcancel + ")");
  ok(v.lend === 2 && info.motoInImport === 2 && info.heavyInPublic === 1, "lend: another model year (moto+import), another maker (heavy+public) (" + v.lend + ")");
  const res = judge({ ...v, owners: 0.5, renewal: 9000, km: { rows: 2.5e6, share: 0.7 } }), m = message(res, "2026-10-25");
  ok(m && m.key === "truth:inv:renewal+owners", "the key names the broken checks: " + (m && m.key));
  ok(m && /50\.00%/.test(m.text) && /9,000/.test(m.text) && /הגבול: עד 5,000/.test(m.text) && m.text.startsWith("<b>🟠 לטיפול היום · נתונים</b>") && m.text.includes("👉 מה לעשות"), "wording");
  try { const { validKey, label } = await import("./alert.mjs"); ok(validKey(m.key) && !/^התראה:/.test(label(m.key).he), "a valid router key with a label: " + label(m.key).he); }
  catch (e) { ok(false, "alert.mjs import: " + e.message); }
  ok(message(judge({ instr: 17000, first: { early: 0, late: 0.88, fleet: 0.98 }, fresh: 1, tests: 1, renewal: 1, dates: 0, reuse: 0, owners: 0, km: { rows: 2.5e6, share: 0.7 }, hook: 0, price: 0, wltp: 16, recalls: 0, pubcancel: 0, lend: 0 }), "x") === null, "nothing to say when every check holds");
  ok(addWeek({ v: 1, weeks: Array.from({ length: 70 }, (_, i) => ({ d: `2025-${String(1 + i % 12).padStart(2, "0")}-${String(1 + Math.floor(i / 12)).padStart(2, "0")}` })) }, { d: "2026-10-25" }).weeks.length === 60, "history keeps 60 weeks");
}

if (process.argv.includes("--selftest")) await selftest();
else process.exitCode = await main();
