// Data truth, daily: does what the app shows still match the Ministry of Transport's registers, car by car?
// Runs site-data-audit.mjs (the checkout's index.html opened like a user, every tab read and compared with the audit's own raw reads of
// the ministry's rows) on a fresh sample every day (the seed is the date), and keeps only what may be public: totals per checked field,
// case ids, and the shown/expected values with anything plate-like removed. The audit's own output (it masks plates, but still) stays in
// the runner's temp folder and is never printed or published.
//   out/latest.json   today: cars read, totals per field, every mismatch (case id, field, shown, expected, the car's make/model/year), and the cars
//                     whose page lacked a register at first (partial), and those a register told me nothing about at first (partial.mine)
//   out/history.json  the last 120 days of totals (read back from the data-truth branch, where Data truth publishes out/)
// One Telegram line through the alert router when a field that has to match did not (key truth:<groups>), or when too few cars could
// be read to call it a check (truth:fail). A page that lacks a register is opened up to three times before it is compared (site-data-audit.mjs,
// 23.12.2026): a car that still lacks it then rings as truth:message, whatever is missing on it. The monthly model counts go to the files only.
//   node site-data-truth.mjs               QUERIES optional, e.g. "n=30;rare=10;minutes=55" (seed= replaces the date)
//   node site-data-truth.mjs --selftest    offline: parsing, privacy scrub, wording, history
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { ministryDown, readHistory } from "./datasets.mjs";
import { msg } from "./tg-text.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const IO = { env: process.env, out: s => console.log(s), fetch: (u, o) => fetch(u, o) };
const HISTORY_URL = "https://raw.githubusercontent.com/ddsabag/vehicle-app/data-truth/history.json";
const LATEST_URL = "https://github.com/ddsabag/vehicle-app/blob/data-truth/latest.json";
export const KEEP_DAYS = 120, MIN_CARS = 10;
// field family -> the words the alert uses (also the ids of the "truth" label in alert.mjs)
export const GROUPS = { page: "איתור הרכב", identity: "פרטי הרכב", status: "סטטוס הרכב", test: "טסט", road: "עלייה לכביש", owners: "בעלויות", km: "ק״מ",
  recalls: "ריקולים", settlements: "הסדרי פשרה", tow: "גרירה", specs: "מפרט", mods: "שינויים ברכב", fee: "אגרת רישוי", price: "מחיר מחירון",
  value: "שווי", tag: "תג נכה", insight: "תובנות", counts: "ספירת רכבים", message: "מידע חלקי", buyer: "סיכום לקונה", stats: "נתוני הדגם",
  dates: "תאריכים", service: "טיפולים", usage: "שווי שימוש", share: "שיתוף" };
// the model-year counts are monthly: files only
// 12.11: the full review's guards (F1, F2, F3, F7) counted soft until the 22.11 release shipped their fixes; hard since that release
// 23.12: the partial-data message too is hard, since the audit says it only of a page it opened again
export const SOFT = new Set(["counts.model_year_active"]);
const ilDay = d => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem" }).format(d);

// anything that could be a plate or a VIN goes: masked plates (12xxx67), dashed plates, bare 7-8 digit runs, 17-character VINs
export const scrub = s => String(s ?? "").replace(/\b\d{2}x{2,5}\d{2}\b/g, "<plate>").replace(/\b\d{2,3}-\d{2,3}-\d{2,3}\b/g, "<plate>")
  .replace(/(?<![\d,.])\d{7,8}(?![\d,.])/g, "<n>").replace(/\b[A-HJ-NPR-Z0-9]{17}\b/g, "<vin>");

export function parse(txt) {
  const r = { cars: 0, sampled: 0, mism: 0, skipped: [], refused: [], fields: {}, cases: {}, list: [], looks: [], again: [], done: false };
  for (const line of String(txt).split("\n")) {
    let m;
    if ((m = line.match(/^SAMPLE (c\d+) \S+ (\S+)/))) { r.sampled++; (r.cases[m[1]] ||= {}).from = m[2]; }
    else if ((m = line.match(/^CASE (c\d+) \S+ (\S+) [^|]*\| ([^|]*?) \| fuel=/))) { const c = r.cases[m[1]] ||= {}; c.primary = m[2]; c.car = scrub(m[3]).replace(/\s+/g, " ").trim();
      // the ministry's registers the judged page still lacks (the catalogue is ours: what is missing without it stays a finding of its own)
      c.lacks = ((line.match(/ lacks=(\S+)/) || [])[1] || "").split(",").filter(k => k && k !== "catalog"); }
    // a page that lacked a register and was opened again: which, and how each request failed ("tech 15.0s ERR_ABORTED")
    else if ((m = line.match(/^PARTIAL (c\d+) look=(\d+) regs=(\S+) \| (.*)$/))) r.looks.push({ id: m[1], look: +m[2], regs: m[3], how: scrub(m[4]).slice(0, 200) });
    // a register that gave the audit itself an empty list for a car it holds (25.12.2026, while the ministry rebuilds it): asked again before anything is compared
    else if ((m = line.match(/^AGAIN (c\d+) look=(\d+) regs=(\S+)$/))) r.again.push({ id: m[1], look: +m[2], regs: m[3] });
    else if ((m = line.match(/^MISMATCH (c\d+) \S+ \| ([^|]+?) \| shown="(.*?)" \| expected="(.*?)"(?: \| evidence: (.*))?$/)))
      r.list.push({ id: m[1], field: m[2].trim(), shown: scrub(m[3]), expected: scrub(m[4]), evidence: scrub(m[5] || "").slice(0, 200) });
    else if ((m = line.match(/^===== SUMMARY: (\d+) cars audited, (\d+) mismatches/))) {
      r.done = true; r.cars = +m[1]; r.mism = +m[2];
      const sk = line.match(/skipped for time: ([c\d,]+)/), rf = line.match(/refused the app: ([c\d,]+)/);
      if (sk) r.skipped = sk[1].split(","); if (rf) r.refused = rf[1].split(",");
    }
    else if ((m = line.match(/^FIELD (\S+)\s+checked=(\d+) mismatched=(\d+)/))) r.fields[m[1]] = [+m[2], +m[3]];
  }
  for (const x of [...r.list, ...r.looks, ...r.again]) { const c = r.cases[x.id] || {}; x.car = c.car || ""; x.from = c.from || ""; }
  // partial: cars whose page lacked a register when first opened; still: those that lacked one on the last look too
  r.partial = new Set(r.looks.map(x => x.id)).size; r.still = Object.values(r.cases).filter(c => (c.lacks || []).length).length;
  return r;
}

const carsWord = n => n === 1 ? "רכב אחד" : `${n} רכבים`;
// what goes to Telegram: null when every field that has to match did
export function verdict(r, day) {
  if (!r.done || r.cars < MIN_CARS)
    return { key: "truth:fail", title: "בדיקת הנתונים היומית לא הצליחה לקרוא מספיק רכבים", body: `נקראו ${r.cars} מתוך ${r.sampled || "?"} רכבים (${day}). בדרך כלל זה אומר שמאגרי משרד התחבורה לא ענו, והאפליקציה עצמה לא נפגעה.`,
      what: "כלום. אם זה חוזר, זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\"." , get text() { return msg({ kind: "today", area: "data", title: this.title, text: this.body, what: this.what }); } };
  const hard = Object.entries(r.fields).filter(([f, [, bad]]) => bad > 0 && !SOFT.has(f));
  if (!hard.length) return null;
  const byGroup = new Map(), cars = new Set(), add = (g, x) => byGroup.set(g, (byGroup.get(g) || new Set()).add(x));
  for (const [f, [, bad]] of hard) {
    const g = f.split(".")[0], ids = new Set(r.list.filter(x => x.field === f).map(x => x.id));
    // everything missing on a page that never got one of the registers is one finding: that it did not get it
    if (ids.size) ids.forEach(i => { add(((r.cases[i] || {}).lacks || []).length ? "message" : g, i); cars.add(i); });
    else for (let i = 0; i < bad; i++) add(g, `${f}#${i}`);   // a totals-only field (the disability tag): counted, never named
  }
  const k = cars.size || Math.max(...[...byGroup.values()].map(s => s.size));
  const groups = [...byGroup.keys()].sort();
  const lines = groups.map(g => `${GROUPS[g] || g}: ${carsWord(byGroup.get(g).size)}`), raw = hard.map(([f, [n, bad]]) => `${f} ${bad}/${n}`).join(", ");
  const what = "כלום. זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\", ועדכון יגיע כשזה מטופל.";
  if (groups.join() === "message") return { key: "truth:message",
    text: msg({ kind: "today", area: "data", title: "חלק מהמאגרים לא ענו לאפליקציה בבדיקה היומית",
      text: `בבדיקה היומית (${day}), ב-${carsWord(k)} מתוך ${r.cars} שנבדקו האפליקציה לא קיבלה תשובה מחלק ממאגרי משרד התחבורה, גם כשהרכב נפתח שוב אחרי כמה דקות. הבדיקה עצמה כן קיבלה מהם תשובה.\nהפירוט, בלי מספרי רכב, בקובץ היומי.`, what, raw }) };
  return { key: "truth:" + groups.join("+"),
    text: msg({ kind: "today", area: "data", title: "האפליקציה הציגה משהו שלא תואם את משרד התחבורה",
      text: `בבדיקה היומית (${day}), ב-${carsWord(k)} מתוך ${r.cars} שנבדקו, משהו שהאפליקציה מציגה לא תאם את מאגרי משרד התחבורה.\n${lines.join(" · ")}\nהפירוט, בלי מספרי רכב, בקובץ היומי.`,
      what, raw }) };
}

export function addDay(hist, entry) {
  const days = (hist && Array.isArray(hist.days) ? hist.days : []).filter(d => d.d !== entry.d);
  days.push(entry); days.sort((a, b) => a.d < b.d ? -1 : 1);
  return { v: 1, days: days.slice(-KEEP_DAYS) };
}

// A check that stops running looks just like one that passes: the count of the model's cars went quiet on 26.10.2026, when the page's sentence
// changed, and nobody saw it until 23.12. So history.json also keeps, for every field, on how many days it ran, the first and the last. Nearly
// every field runs every day (112 of 120 over 65 days); one that ran steadily and is missing from the last three audits is named in one quiet line
export const QUIET = 3, STEADY = 5, FULL = 20;   // audits without it, days it ran before that, and the cars that make a day's audit count
export function addRan(ran, r, day) {
  const out = { ...ran };
  if (r.cars >= FULL) for (const [f, [cnt]] of Object.entries(r.fields)) { const [n, from, last] = out[f] || [0, day, ""]; if (cnt && last !== day) out[f] = [n + 1, from, day]; }
  return out;
}
export function stopped(hist) {
  const ds = hist.days.filter(x => x.cars >= FULL).map(x => x.d), between = (a, b) => ds.filter(d => d >= a && d <= b).length;
  return Object.entries(hist.ran || {}).filter(([, [n, from, last]]) => n >= STEADY && n >= .9 * between(from, last) && ds.filter(d => d > last).length >= QUIET).map(([f]) => f).sort();
}
export function quietText(list) {
  const areas = [...new Set(list.map(f => GROUPS[f.split(".")[0]] || f.split(".")[0]))].join(", ");
  return msg({ kind: "info", area: "data", title: list.length === 1 ? "בדיקה אחת בבדיקת הנתונים היומית הפסיקה לרוץ" : `${list.length} בדיקות בבדיקת הנתונים היומית הפסיקו לרוץ`,
    text: `כבר ${QUIET} ימים שהבדיקה לא מוצאת באפליקציה את מה שהיא אמורה להשוות (${areas}). בדרך כלל זה אומר שמשהו בעמוד שינה ניסוח או מקום, ולא שהנתון שגוי. השרשור "נתונים ואמינות" מתקן את הבדיקה.`, raw: list.join(", ") });
}
async function tellQuiet(list, links) {
  if (list.length) IO.out(`stopped running: ${list.join(", ")}`);
  if (IO.env.DRY_RUN === "1") return;
  let router = null; try { router = await import("./alert.mjs"); } catch { return; }
  if (list.length) await router.alert("summary", "truth:quiet", quietText(list), links, { today: "silent", legacy: () => false });
  else if ((((await router.readState()) || {}).items || {})["truth:quiet"]?.open) IO.out(`closed ${await router.resolve(["truth:quiet"])} of truth:quiet`);
}

async function telegram(text, silent = false) {
  try {
    const r = await IO.fetch(`https://api.telegram.org/bot${IO.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: IO.env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, ...(silent ? { disable_notification: true } : {}) }), signal: AbortSignal.timeout(20000) });
    IO.out(`telegram ${r.status}`); return r.ok;
  } catch (e) { IO.out(`telegram failed: ${e.message}`); return false; }
}
// too few cars read while Ministry watch found a register the audit reads down this morning: the same outage it already rang for. The line
// says so, and the morning run sends it silently (a run started by a deploy still rings: the new page may be the cause)
const AUDIT_SETS = new Set(["active", "tech", "owners"]);
export async function sameOutage(v) {
  if (v.key !== "truth:fail") return null;
  const down = (await ministryDown(Date.now(), u => IO.fetch(u, { signal: AbortSignal.timeout(10000) })) || []).filter(d => AUDIT_SETS.has(d.key));
  if (!down.length) return null;
  const silent = IO.env.GITHUB_EVENT_NAME === "schedule";
  return { text: msg({ kind: silent ? "info" : "today", area: "data", title: v.title,
    text: `${v.body}\nשומר מאגרי משרד התחבורה כבר דיווח הבוקר שלא ענה: ${down.map(d => d.title).join(", ")}. כנראה זו אותה תקלה.`, what: silent ? "" : v.what }), silent };
}
async function send(v, links) {
  const same = await sameOutage(v);
  if (same) { v = { ...v, text: same.text }; IO.out(`same outage Ministry watch reported${same.silent ? ": sent silently" : ""}`); }
  if (IO.env.DRY_RUN === "1" || !IO.env.TELEGRAM_BOT_TOKEN || !IO.env.TELEGRAM_CHAT_ID) { IO.out(`(no message sent: ${IO.env.DRY_RUN === "1" ? "dry run" : "no Telegram secrets"})\n${v.key}\n${v.text}`); return true; }
  const silent = !!same?.silent;
  let router = null; try { router = await import("./alert.mjs"); } catch { /* legacy below */ }
  // the router rings a "day" item by day whatever `today` says: the same-outage line goes as "summary" (the Sunday block, or a silent line)
  const r = router ? await router.alert(silent ? "summary" : "day", v.key, v.text, links, { today: silent ? "silent" : "loud", legacy: () => telegram(v.text, silent) }) : { delivered: await telegram(v.text, silent) };
  return !!(r && r.delivered);
}

// a clean run closes the truth items still open from an earlier run (Dudu 25.10: a bot reports what it fixed); the router tells the outcome
// once ("✅ בוצע · חזר לתקין") and the morning ledger lists it. The weekly invariants and the monthly deep audit close their own items
export const openTruth = s => Object.entries((s && s.items) || {}).filter(([k, it]) => it && it.open && /^truth:(?!inv|done|deep|quiet)/.test(k)).map(([k]) => k);
async function closeOpen() {
  if (IO.env.DRY_RUN === "1") return;
  let router = null; try { router = await import("./alert.mjs"); } catch { return; }
  const keys = openTruth(await router.readState());
  if (keys.length) IO.out(`closed ${await router.resolve(keys)} of ${keys.join(", ")}`);
}

function runAudit(queries, file) {
  return new Promise(res => {
    const fd = fs.openSync(file, "w");
    const p = spawn(process.execPath, [path.join(HERE, "site-data-audit.mjs")], { env: { ...process.env, QUERIES: queries }, stdio: ["ignore", fd, fd] });
    p.on("close", code => { fs.closeSync(fd); res(code); });
    p.on("error", () => { fs.closeSync(fd); res(-1); });
  });
}

async function main() {
  const OPTS = Object.fromEntries(String(IO.env.QUERIES || "").split(/[;,]\s*(?=[a-z]+=)/).map(s => s.split("=")).filter(a => a[0]).map(([k, ...v]) => [k.trim(), v.join("=").trim()]));
  const day = ilDay(new Date()), seed = OPTS.seed || day.replace(/-/g, "");
  const n = Number(OPTS.n || 30), rare = Number(OPTS.rare || 10), minutes = Number(OPTS.minutes || 55);   // a car of another register takes about 2 min, an active one 1: 40 cars fit
  const queries = `seed=${seed};n=${n};rare=${rare};minutes=${minutes};makers=0`;
  const tmp = fs.mkdtempSync(path.join(IO.env.RUNNER_TEMP || os.tmpdir(), "truth-")), file = path.join(tmp, "audit.txt");
  IO.out(`data truth ${day}: auditing ${n} active cars + ${rare} from the other registers (seed ${seed}, up to ${minutes} min); the audit's own output stays in the runner's temp folder`);
  const t0 = Date.now(), code = await runAudit(queries, file);
  const r = parse(fs.readFileSync(file, "utf8"));
  IO.out(`audit exit ${code} after ${Math.round((Date.now() - t0) / 60000)} min: ${r.cars} cars read of ${r.sampled} sampled, ${r.mism} mismatches${r.skipped.length ? `, ${r.skipped.length} skipped for time` : ""}${r.refused.length ? `, ${r.refused.length} refused by the ministry` : ""}`);
  for (const [f, [cnt, bad]] of Object.entries(r.fields).sort()) if (bad) IO.out(`FIELD ${f} checked=${cnt} mismatched=${bad}${SOFT.has(f) ? " (soft)" : ""}`);
  for (const x of r.looks) IO.out(`PARTIAL ${x.id} ${x.from} ${x.car} | look ${x.look} | did not reach the page: ${x.regs} | ${x.how}`);
  if (r.partial) IO.out(`${r.partial} cars whose page lacked a register at first, ${r.still} still lacked one on the last look`);
  for (const x of r.again) IO.out(`AGAIN ${x.id} ${x.from} ${x.car} | look ${x.look} | gave the audit itself no row: ${x.regs}`);
  for (const x of r.list) IO.out(`MISMATCH ${x.id} ${x.from} ${x.car} | ${x.field} | shown="${x.shown}" | expected="${x.expected}"`);
  fs.mkdirSync("out", { recursive: true });
  const latest = { v: 1, d: day, seed, cars: r.cars, sampled: r.sampled, mism: r.mism, skipped: r.skipped.length, refused: r.refused.length, fields: r.fields, list: r.list, partial: { cars: r.partial, still: r.still, looks: r.looks, mine: r.again }, auditExit: code };
  fs.writeFileSync("out/latest.json", JSON.stringify(latest, null, 1));
  const hist = await readHistory(IO.env.HISTORY_URL || HISTORY_URL, u => IO.fetch(u, { signal: AbortSignal.timeout(20000) }));
  const hard = Object.entries(r.fields).filter(([f, [, bad]]) => bad > 0 && !SOFT.has(f)).reduce((s, [, [, bad]]) => s + bad, 0);
  const next = { ...addDay(hist, { d: day, seed, cars: r.cars, sampled: r.sampled, mism: r.mism, hard, ...(r.partial ? { partial: r.partial, still: r.still } : {}), f: Object.fromEntries(Object.entries(r.fields).filter(([, [, bad]]) => bad)) }), ran: addRan(hist && hist.ran, r, day) };
  if (hist === undefined) IO.out("history.json could not be read: it stays as it is, without today");
  else fs.writeFileSync("out/history.json", JSON.stringify(next));
  const v = verdict(r, day);
  const links = [IO.env.RUN_URL, LATEST_URL].filter(Boolean);
  if (hist !== undefined) await tellQuiet(stopped(next), links);
  if (!v) { IO.out("every field that has to match did"); await closeOpen(); return 0; }
  return (await send(v, links)) ? 0 : 1;
}

async function selftest() {
  const fake = [
    "site-data-audit seed=20261021 n=30 rare=10 index.html 600 KB, datasets 16",
    "SAMPLE c001 12xxx67 active y=2005 own=פרטי fuel=petrol of 1234",
    "SAMPLE c002 34xxxx78 cancel cancel of 99",
    "CASE c001 12xxx67 active 9s/8req | טויוטה יפן COROLLA 2005 | fuel=בנזין own=פרטי | owners=2 | errs=- | mismatches=1",
    'MISMATCH c001 12xxx67 | test.pill | shown="טסט לא בתוקף" | expected="טסט בתוקף (exp 2026-10-25)" | evidence: tokef_dt=2026-10-25 mivchan_acharon_dt=2025-10-20 plate 1234567 vin JTDBR32E720123456',
    "CASE c002 34xxxx78 cancel 7s/14req | פיג'ו צרפת 206 2003 | fuel=בנזין own=פרטי | owners=0 | errs=- | mismatches=0",
    "===== SUMMARY: 12 cars audited, 2 mismatches, 900 requests by the harness (0 refused and retried), 30 min",
    "FIELD counts.model_year_active     checked=12 mismatched=1 [c009]",
    "FIELD tag.insight                  checked=3 mismatched=1 (totals only)",
    "FIELD test.pill                    checked=12 mismatched=1 [c001]",
    "FIELD tow.limits                   checked=10 mismatched=0",
  ].join("\n");
  const ok = (c, m) => { if (!c) { console.log("FAIL " + m); process.exitCode = 1; } else console.log("ok   " + m); };
  const r = parse(fake);
  ok(r.done && r.cars === 12 && r.sampled === 2 && r.list.length === 1, "summary, samples and mismatches parsed");
  ok(r.list[0].car === "טויוטה יפן COROLLA 2005" && r.list[0].from === "active", "the case's car and register are attached");
  const pub = JSON.stringify(r.list);
  ok(!/\d{2}x+\d{2}|1234567|JTDBR32E720123456/.test(pub), "no plate, masked plate or VIN in what is published");
  const v = verdict(r, "2026-10-21");
  ok(v && v.key === "truth:tag+test", "key names the groups, soft fields left out: " + (v && v.key));
  ok(v && /ב-רכב אחד מתוך 12/.test(v.text) && /טסט: רכב אחד/.test(v.text) && /תג נכה: רכב אחד/.test(v.text) && v.text.startsWith("<b>🟠 לטיפול היום · נתונים</b>") && v.text.includes("👉 מה לעשות"), "wording");
  try { const { validKey, label } = await import("./alert.mjs"); ok(validKey(v.key) && validKey("truth:fail"), "keys are valid router keys");
    ok(/תג נכה/.test(label(v.key).he) && !/^התראה:/.test(label("truth:fail").he), "the router has labels for them: " + label(v.key).he);
    ok(Object.entries(GROUPS).every(([g, he]) => label("truth:" + g).he.endsWith(": " + he)), "the router names every group as this file does"); }
  catch (e) { ok(false, "alert.mjs import: " + e.message); }
  ok(verdict(parse(fake.replace("12 cars audited", "3 cars audited")), "x").key === "truth:fail", "too few cars -> truth:fail");
  ok(openTruth({ items: { "truth:specs": { open: true }, "truth:fail": { open: true }, "truth:inv:fresh": { open: true }, "truth:inv-fail": { open: true }, "truth:done": { open: true }, "truth:page": { open: false }, "smoke:x": { open: true }, "truth:deep:owners": { open: true }, "truth:deep-fail": { open: true } } }).join() === "truth:specs,truth:fail",
    "a clean run closes the open daily items only");
  ok(verdict(parse(fake.replace(/mismatched=1/g, "mismatched=0")), "x") === null, "nothing to say when every field matched");
  // 23.12.2026: a page that lacked a register (one request hung) is opened again before it is compared
  const look = (n, regs) => `PARTIAL c001 look=${n} regs=${regs} | 17s/14req | tech 15.0s ERR_ABORTED; other 0.3s HTTP 409 plate 8888888`;
  const clean = fake.replace(/mismatched=1/g, "mismatched=0").replace("12 cars audited, 2 mismatches", "12 cars audited, 0 mismatches").split("\n").filter(l => !/^MISMATCH/.test(l)).join("\n");
  let q = parse([look(1, "tech"), look(2, "cont+model"), clean].join("\n"));
  ok(q.partial === 1 && q.still === 0 && q.looks.length === 2 && q.looks[1].regs === "cont+model" && q.looks[0].car === "טויוטה יפן COROLLA 2005" && verdict(q, "x") === null, "a page whole on a later look: counted, no message");
  ok(!/8888888/.test(JSON.stringify(q.looks)), "no plate in the looks that are published");
  q = parse(["AGAIN c001 look=1 regs=import+model.wltp", look(1, "active:none"), clean].join("\n"));
  ok(q.again.length === 1 && q.again[0].regs === "import+model.wltp" && q.again[0].car === "טויוטה יפן COROLLA 2005" && q.looks[0].regs === "active:none" && q.still === 0 && verdict(q, "x") === null, "an empty answer that filled up on a later ask: counted, no message");
  const miss = (id, f) => `MISMATCH ${id} 12xxx67 | ${f} | shown="" | expected="x"`, field = (f, ids) => `FIELD ${f} checked=12 mismatched=${ids.length} [${ids}]`;
  const lack = regs => clean.replace("COROLLA 2005 | fuel=בנזין own=פרטי | owners=2 | errs=- |", `COROLLA 2005 | fuel=בנזין own=פרטי | owners=2 | errs=- app-errs=${regs} lacks=${regs} |`);
  const gone = ["km.shown", "mods.structure", "message.partial_data"], lost = [look(1, "tech"), look(2, "tech"), look(3, "tech"), ...gone.map(f => miss("c001", f)), lack("tech"), ...gone.map(f => field(f, ["c001"]))].join("\n");
  let w = verdict(q = parse(lost), "2026-12-23");
  ok(q.still === 1 && w.key === "truth:message" && /ב-רכב אחד מתוך 12/.test(w.text) && /נפתח שוב/.test(w.text) && !/ק״מ/.test(w.text) && w.text.includes("👉 מה לעשות"), "a register the page never got: one finding, not one per missing field: " + (w && w.key));
  w = verdict(parse([lost, miss("c002", "test.pill"), field("test.pill", ["c002"])].join("\n")), "2026-12-23");
  ok(w.key === "truth:message+test" && /ב-2 רכבים מתוך 12/.test(w.text) && /מידע חלקי: רכב אחד/.test(w.text) && /טסט: רכב אחד/.test(w.text), "beside a real mismatch on another car both are named: " + w.key);
  w = verdict(parse([miss("c001", "recalls.model_list"), lack("catalog"), field("recalls.model_list", ["c001"])].join("\n")), "2026-12-23");
  ok(w.key === "truth:recalls", "the catalogue is ours: what is missing without it keeps its own name: " + w.key);
  const h = addDay({ v: 1, days: Array.from({ length: 130 }, (_, i) => ({ d: `2026-0${1 + Math.floor(i / 28)}-${String(1 + i % 28).padStart(2, "0")}` })) }, { d: "2026-10-21" });
  ok(h.days.length === KEEP_DAYS && h.days.at(-1).d === "2026-10-21", "history keeps the last 120 days");
  ok(addDay({ v: 1, days: [{ d: "2026-10-21", cars: 1 }] }, { d: "2026-10-21", cars: 2 }).days.length === 1, "a second run the same day replaces the entry");
  // the history is read before today is added to it (23.12.2026)
  { const reads = async (...a) => { let i = 0; const got = await readHistory("u", async () => { const x = a[Math.min(i++, a.length - 1)]; if (x === "off") throw new Error("offline"); return { ok: x === 200, status: x, json: async () => ({ v: 1 }) }; }, 0); return `${got === undefined ? "lost" : JSON.stringify(got)}/${i}`; };
    ok(await reads(200) === '{"v":1}/1' && await reads("off", 503, 200) === '{"v":1}/3' && await reads(404) === "null/1" && await reads("off") === "lost/3" && await reads(503) === "lost/3", "a history that cannot be read is not taken for one that was never written"); }
  // a check that stopped running (23.12.2026)
  { const dd = i => `2026-11-${String(i).padStart(2, "0")}`, run = (h, i, fields, cars = 40) => ({ ...addDay(h, { d: dd(i), cars }), ran: addRan(h && h.ran, { cars, fields: Object.fromEntries(fields.map(f => [f, [12, 0]])) }, dd(i)) });
    let q = null; const at = {};
    for (let i = 1; i <= 20; i++) { q = run(q, i, ["test.pill", ...(i <= 10 ? ["counts.model_year_active"] : []), ...(i % 3 === 1 && i < 14 ? ["status.public_use"] : []), ...(i <= 3 ? ["page.result"] : [])]); at[i] = stopped(q).join(); }
    ok(at[10] === "" && at[12] === "" && at[13] === "counts.model_year_active" && at[20] === "counts.model_year_active", "a steady check missing from three audits is named, and only it: not one that runs now and then, nor one seen on three days");
    ok(q.ran["test.pill"].join() === `20,${dd(1)},${dd(20)}` && run(q, 20, ["test.pill"]).ran["test.pill"][0] === 20, "a second run the same day counts the day once");
    let s = q; for (let i = 21; i <= 25; i++) s = run(s, i, [], 4);
    ok(stopped(s).join() === "counts.model_year_active" && s.ran["test.pill"][2] === dd(20), "days on which the ministry did not answer say nothing about the checks");
    ok(stopped(run(s, 26, ["test.pill", "counts.model_year_active"])).length === 0, "a check that runs again is not named");
    ok(stopped({ v: 1, days: [{ d: dd(1), cars: 40 }] }).length === 0, "a history without the new part: nothing to say");
    const t = quietText(["counts.model_year_active"]), { validKey, label } = await import("./alert.mjs");
    ok(t.startsWith("<b>🔵 לידיעה") && t.includes("ספירת רכבים") && t.includes("👌") && validKey("truth:quiet") && /הפסיקה לרוץ$/.test(label("truth:quiet").he) && label("truth:quiet").sect === "fyi", "the quiet line and its label");
    ok(openTruth({ items: { "truth:quiet": { open: true }, "truth:test": { open: true } } }).join() === "truth:test", "a clean run does not close it"); }
  // Ministry watch's morning reading (status.json), mocked
  const keep = { fetch: IO.fetch, env: IO.env };
  const status = (sets, checked = new Date(Date.now() - 36e5).toISOString()) => { IO.fetch = async () => ({ ok: true, json: async () => ({ checked, sets }) }); };
  const fail = verdict(parse(fake.replace("12 cars audited", "3 cars audited")), "x");
  IO.env = { GITHUB_EVENT_NAME: "schedule" };
  status({ active: { ok: false }, tech: { ok: true }, wltp: { ok: true } });
  let s = await sameOutage(fail);
  ok(s && s.silent && /שומר מאגרי משרד התחבורה כבר דיווח/.test(s.text) && s.text.startsWith("<b>🔵 לידיעה") && s.text.includes("👌") && s.text.includes("רכב פרטי ומסחרי"), "active register down this morning: same outage, silent");
  ok(await sameOutage(v) === null, "a field mismatch is never put down to an outage");
  IO.env = { GITHUB_EVENT_NAME: "workflow_dispatch" };
  s = await sameOutage(fail);
  ok(s && !s.silent, "a run started by a deploy still rings, with the line");
  IO.env = { GITHUB_EVENT_NAME: "schedule" };
  status({ active: { ok: true }, wltp: { ok: false } });
  ok(await sameOutage(fail) === null, "a register the audit does not read being down explains nothing");
  status({ active: { ok: false } }, new Date(Date.now() - 13 * 36e5).toISOString());
  ok(await sameOutage(fail) === null, "a reading older than 12 hours is not used");
  IO.fetch = async () => { throw new Error("offline"); };
  ok(await sameOutage(fail) === null, "status.json unreadable: rings as before");
  Object.assign(IO, keep);
}

if (process.argv.includes("--selftest")) await selftest();
else process.exitCode = await main();
