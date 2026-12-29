// Self-test of new-recalls.mjs (alert-check.yml: node .github/scripts/new-recalls.mjs --selftest): a small made-up catalogue, day after day, with the page's own matcher
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {build, KEEP_DAYS, BRAKE_IDS} from "./new-recalls.mjs";
import {appRecalls} from "./app-matcher.mjs";
const HERE = path.dirname(fileURLToPath(import.meta.url)), ROOT = path.resolve(HERE, "../.."), clone = x => JSON.parse(JSON.stringify(x));

/* three makers: Toyota Japan (100: Corolla petrol and hybrid, Yaris), Kia Korea (200: Sportage, and a Sorento as a plug-in and as a van) and a Mazda that stands for all the other cars on the road */
const COLS = ["sug_degem", "degem_cd", "degem_nm", "shnat_yitzur", "nefah_manoa", "merkav", "ramat_gimur", "delek_nm", "technologiat_hanaa_nm", "kinuy_mishari", "mispar_rechavim_pailim"];
const car = (code, name, year, cars, o = {}) => [o.type || "P", code, "T" + code, year, 1600, "סדאן", "", o.fuel || "בנזין", o.tech || "הנעה רגילה", name, cars];
const CARS = {100: ["טויוטה יפן", {COROLLA: [2020, 2021, 2022, 2023].flatMap(y => [car(11, "COROLLA", y, 500), car(12, "COROLLA", y, 700, {tech: "היברידי רגיל"})]), YARIS: [2021, 2022].map(y => car(20, "YARIS", y, 400))}],
  200: ["קאיה קוריאה", {SPORTAGE: [2021, 2022, 2023].map(y => car(31, "SPORTAGE", y, 900)), SORENTO: [2022, 2023].flatMap(y => [car(40, "SORENTO", y, 100, {fuel: "חשמל/בנזין", tech: "PLUG-IN"}), car(41, "SORENTO", y, 6000, {type: "M"})])}], 300: ["מאזדה יפן", {MAZDA3: [car(50, "MAZDA 3", 2021, 100000)]}]};
const rec = (id, brand, model, from, to, text, o = {}) => ({RECALL_ID: id, TOZAR_CD: 1, TOZAR_TEUR: brand, DEGEM: model, SHNAT_RECALL: o.y || +to.slice(0, 4), BUILD_BEGIN_A: from, BUILD_END_A: to, SUG_RECALL: "תקלה סידרתית בטיחותית", SUG_TAKALA: o.s || "בלמים", TEUR_TAKALA: text, OFEN_TIKUN: "טיפול", YEVUAN_TEUR: "", TELEPHONE: "", WEBSITE: ""});
const OLD = {100: Array.from({length: 40}, (_, i) => rec(801 + i, "TOYOTA", "COROLLA", "2020-01-01", "2020-12-31", "ישן " + i, {y: 2021})), 200: [rec(901, "KIA", "SPORTAGE", "2021-01-01", "2021-12-31", "ישן", {y: 2022})]};

export function run(){
  let bad = 0; const ok = (is, want, what) => { const a = JSON.stringify(is), b = JSON.stringify(want), good = a === b; if (!good) bad++; console.log(`${good ? "ok  " : "FAIL"} ${what}${good ? "" : `: got ${a}, wanted ${b}`}`); };
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "newrec-")), app = appRecalls(path.join(ROOT, "index.html"));
  const write = (dir, more = {}, cars = CARS) => {   // a catalogue as catalog-build.mjs writes it
    const meta = {u: "x", makers: {}, rec: []}; fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(dir + "/r", {recursive: true});
    for (const [cd, [n, models]] of Object.entries(cars)) {
      fs.mkdirSync(`${dir}/c/${cd}`, {recursive: true}); const idx = {n, cd: +cd, tozar: "", eretz: "", cols: COLS, models: {}};
      for (const [m, rows] of Object.entries(models)) { const ys = rows.map(r => r[3]); fs.writeFileSync(`${dir}/c/${cd}/${m}.json`, JSON.stringify({rows})); idx.models[m] = [m, rows.length, Math.min(...ys), Math.max(...ys)]; }
      fs.writeFileSync(`${dir}/c/${cd}.json`, JSON.stringify(idx)); meta.makers[cd] = {n, m: Object.keys(models), y: Object.values(idx.models).map(x => [x[2], x[3]])};
      const rows = (OLD[cd] || []).slice(more.half ? 20 : 0).concat(more[cd] || []); if (rows.length) { meta.rec.push(cd); fs.writeFileSync(`${dir}/r/${cd}.json`, JSON.stringify({u: "x", rows})); }
    }
    fs.writeFileSync(`${dir}/meta.json`, JSON.stringify(meta)); return dir;
  };
  const go = (more, prev, day, o = {}) => build({OUT: write(tmp + "/cat", more, o.cars), prev, day, app, answer: o.answer || ""}), ids = r => r.file.items.map(x => [x.id, x.ids, x.d]);
  const A = rec(1001, "TOYOTA", "COROLLA", "2021-01-01", "2022-06-30", "חשש לתקלה בבלמים", {y: 2026}), B = rec(1002, "TOYOTA", "COROLLA", "2021-01-01", "2022-06-30", "חשש  לתקלה בבלמים ", {y: 2026});
  const first = go({}, null, "2026-05-01");
  ok([first.file.items, first.state.seen.length, first.file.first], [[], 41, "2026-05-01"], "the first run writes down every recall and calls nothing new");
  const quiet = go({}, first, "2026-05-02"); ok([quiet.file.items, quiet.state.seen.length], [[], 41], "a day with nothing new");
  const one = go({100: [A]}, quiet, "2026-05-03");
  ok(ids(one), [[1001, [1001], "2026-05-03"]], "a new recall is told, with our own first day of it");
  ok(one.file.items[0].k, {"100|P": {2021: [11, 12], 2022: [11, 12]}}, "its cars: the model it names, of its build years, both drives; not the Yaris, not 2020 or 2023");
  ok([one.file.items[0].s, one.file.items[0].t, one.file.items[0].b], ["בלמים", "חשש לתקלה בבלמים", "2021-01-01"], "its words and the start of its build range");
  ok([one.state.seen.length, one.state.seen.at(-1)], [42, 1001], "and it is written down as seen");
  const two = go({100: [A, B]}, one, "2026-05-06");
  ok(ids(two), [[1001, [1001, 1002], "2026-05-03"]], "a second batch of the same defect joins it: the same number, the same first day, nobody is told twice");
  const S = rec(1003, "KIA", "SORENTO PHEV", "2022-01-01", "2023-12-31", "חשש לתקלה בכבל הטעינה", {y: 2026, s: "אחר"}), plug = go({100: [A, B], 200: [S]}, two, "2026-05-07");
  ok([plug.file.items[0].id, plug.file.items[0].s, plug.file.items[0].k], [1003, "", {"200|P": {2022: [40], 2023: [40]}}], "a recall of the plug-in is not told to the petrol one; the newest stands first; «אחר» is no system");
  const late = go({100: [A, B, rec(700, "TOYOTA", "YARIS", "2021-01-01", "2022-12-31", "נוסף מאוחר", {y: 2023})], 200: [S]}, plug, "2026-05-08");
  ok([late.file.items.length, late.state.seen.includes(700)], [2, true], "an older recall that joins the list late is written down and told to nobody");
  const jan = d => go({100: [rec(1100, "TOYOTA", "YARIS", "2021-01-01", "2022-12-31", "של השנה שעברה", {y: 2026})]}, first, d).file.items.length;
  ok([jan("2027-01-04"), jan("2027-03-31"), jan("2027-04-01")], [1, 1, 0], "last year's recalls are news until the end of March");
  const plus = n => new Date(Date.parse("2026-05-06") + n * 864e5).toISOString().slice(0, 10);
  ok([go({100: [A, B]}, two, plus(KEEP_DAYS)).file.items.length, go({100: [A, B]}, two, plus(KEEP_DAYS + 1)).file.items.length], [1, 0], `an item leaves the file ${KEEP_DAYS} days after its last batch`);
  ok(ids(go({100: [B]}, two, "2026-05-09")).map(x => x.slice(0, 2)), [[1001, [1002]]], "a batch the ministry took back leaves, and the number stays");
  ok(go({half: 1}, one, "2026-05-09").file.items.length, 1, "half the list missing is half a load, not recalls taken back: the item stays");
  ok(go({half: 1}, one, "2026-05-09").file.items[0].k, one.file.items[0].k, "with the cars of the day before");
  const more = clone(CARS); more[100][1].COROLLA.push(car(13, "COROLLA", 2022, 5)); ok(go({100: [A, B]}, two, "2026-05-10", {cars: more}).file.items[0].k["100|P"][2022], [11, 12, 13], "a model code that joined the register gets the recall too");
  const flood = {100: Array.from({length: BRAKE_IDS + 1}, (_, i) => rec(2000 + i, "TOYOTA", "SUPRA", "2021-01-01", "2021-12-31", "תקלה " + i, {y: 2026})).concat(A)}, stop = go(flood, one, "2026-05-09");
  ok([stop.brake && stop.brake.n, stop.file, stop.state], [BRAKE_IDS + 1, one.file, one.state], "the brake: a day with far more new recalls than usual leaves both files as they were");
  ok([go(flood, one, "2026-05-09", {answer: "tell"}).file.items.length, go(flood, one, "2026-05-09", {answer: "hold"}).file.items.length, go(flood, one, "2026-05-09", {answer: "hold"}).state.seen.length], [BRAKE_IDS + 2, 1, BRAKE_IDS + 43], "and a person decides: tell them all, or write them down as seen");
  const wide = go({200: [rec(1200, "KIA", "SPORTAGE,SORENTO", "2021-01-01", "2023-12-31", "כמעט כולם", {y: 2026})]}, first, "2026-05-09"); ok(!!wide.brake, true, "the brake also holds one recall that reaches far more cars than usual");
  // the command itself: the files are written, a stored file that cannot be read never stops the catalogue
  const cli = (prev, day) => { write(tmp + "/cat", {100: [A]}); try { execFileSync(process.execPath, [path.join(HERE, "new-recalls.mjs")], {env: {...process.env, OUT: tmp + "/cat", PREV: prev, DAY: day, ROOT, NEW_RECALLS: ""}, stdio: "pipe"}); return 0; } catch (e) { return e.status; } }, has = f => fs.existsSync(`${tmp}/cat/${f}`);
  fs.mkdirSync(tmp + "/p"); ok([cli(tmp + "/p", "2026-05-01"), JSON.parse(fs.readFileSync(tmp + "/cat/new-recalls.json")).items, has("new-recalls-alert.txt")], [0, [], false], "no file of the day before: a first run, and no message");
  fs.copyFileSync(tmp + "/cat/new-recalls.json", tmp + "/p/new-recalls.json"); fs.writeFileSync(tmp + "/p/new-recalls-state.json", "{"); ok([cli(tmp + "/p", "2026-05-02"), has("new-recalls-alert.txt")], [0, true], "a stored file that is broken: a message, and the catalogue goes on");
  const text = fs.readFileSync(tmp + "/cat/new-recalls-alert.txt", "utf8"); ok([/לא נבנה היום/.test(text), /זכאי|הרכב נכלל/.test(text)], [true, false], "the message says what happened");
  fs.rmSync(tmp, {recursive: true, force: true}); console.log(bad ? `${bad} FAILED` : "all passed"); process.exitCode = bad ? 1 : 0;
}
