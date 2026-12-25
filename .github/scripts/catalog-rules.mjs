// The catalogue watchdog: after every catalogue build it looks at what is NEW in the register (models, years, trims) and runs the
// picker's own rules on it (12-character cuts completed by TRIM_FIX in index.html, typo twins one slip apart, same-importer names
// with an identical registered spec and price, official importer by cars on the road). What the rules handle is listed for the record;
// a cut word whose completion is clear is added to trim-fix.json, which the app reads from the site (since 1.11, no release);
// what they cannot (an unclear cut, a name that looks like a code) is flagged, and a Telegram line is written so the rule table can be extended. State (what was already seen, and the flagged cuts not handled yet) lives next to the catalogue on
// the catalog-data branch; a run that finds every flagged cut handled closes the open "catalog" alert through the router.
//   OUT   catalogue directory written by catalog-build.mjs (default out)
//   PREV  previous rules-state.json (default: fetched from the catalog-data branch; missing (404) = first run, no alert; any other failed read stops)
//   node catalog-rules.mjs --selftest   offline check of the cut rule and of what keeps a flagged cut open
import fs from "node:fs";
import { msg as tgMsg } from "./tg-text.mjs";
import * as TF from "./trim-fix.mjs";
const OUT = process.env.OUT || "out", PREV = process.env.PREV || "";
const RAW = "https://raw.githubusercontent.com/ddsabag/vehicle-app/catalog-data/rules-state.json";
// what the app applies: TRIM_FIX in index.html plus trim-fix.json at the site root (trim-fix.mjs). A confident completion of a new cut is
// added to trim-fix.json here and committed to main by catalog.yml, so the app shows it with no release (Dudu 1.11: "אי אפשר שיהיה אוטומטי?").
const FIX_FILE = process.env.FIX_FILE || TF.FILE;
const APP_FIX = TF.appFix("index.html"), fixFile = TF.readFile(FIX_FILE), fixWas = JSON.stringify(fixFile.fix);
const TRIM_FIX = TF.effective(APP_FIX, fixFile);
const norm = t => String(t || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
function lev(a, b, max){   // edit distance with a swap of two neighbouring letters counting as one slip; stops early above max
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let p2 = null, p1 = Array.from({length: b.length + 1}, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]; let lo = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(p1[j] + 1, cur[j - 1] + 1, p1[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (p2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, p2[j - 2] + 1);
      cur[j] = v; if (v < lo) lo = v;
    }
    if (lo > max) return max + 1;
    p2 = p1; p1 = cur;
  }
  return p1[b.length];
}
const SPEC = ["nefah_manoa", "koah_sus", "technologiat_hanaa_nm", "delek_nm", "automatic_ind", "hanaa_nm", "merkav", "mispar_dlatot", "mispar_moshavim", "mishkal_kolel", "mispar_kariot_avir", "ramat_eivzur_betihuty", "mehir", "kosher_grira_im_blamim", "kosher_grira_bli_blamim", "CO2_WLTP", "kamut_CO2", "kvutzat_zihum", "kvuzat_agra_cd", "mazgan_ind", "halon_bagg_ind", "galgaley_sagsoget_kala_ind", "hege_koah_ind", "mispar_halonot_hashmal", "abs_ind", "bakarat_yatzivut_ind", "maarechet_ezer_labalam_ind", "bakarat_stiya_menativ_ind", "bakarat_stiya_activ_s", "nitur_merhak_milfanim_ind", "zihuy_beshetah_nistar_ind", "bakarat_shyut_adaptivit_ind", "zihuy_holchey_regel_ind", "blimat_hirum_lifnei_holhei_regel_ofanaim", "zihuy_rechev_do_galgali", "matzlemat_reverse_ind", "blima_otomatit_nesia_leahor", "hayshaney_lahatz_avir_batzmigim_ind", "hayshaney_hagorot_ind", "shlita_automatit_beorot_gvohim_ind", "teura_automatit_benesiya_kadima_ind", "zihuy_tamrurey_tnua_ind", "zihuy_matzav_hitkarvut_mesukenet_ind", "bakarat_mehirut_isa", "hitnagshut_cad_shetah_met"];
const impName = x => String(x || "").replace(/\s*בע['"׳״]{0,2}מ\.?\s*$|\s*בעמ\s*$/, "").replace(/\s+/g, " ").trim();
// 12-character cuts. The register keeps 12 characters of a trim, so a 12-character name can end in a cut word ("COMFORT HYBR"), but most
// end in a whole one ("PLT ULTIMATE", "QUADRIFOGLIO": 2,593 of the 3,861 names the first rule would flag, 26.10). A last word is whole when
// TRIM_FIX completes to it or it stands in two names under 12 characters, where nothing was cut. It is a cut when such a whole word starts
// with it: the most common one is the likely completion, and TRIM_FIX needs it. Otherwise nothing tells (glued words like MPERFORMANCE,
// rare whole words): listed, no alert. A name cut at the front ("PORT PREMIUM" for SPORT PREMIUM) is not judged here.
function cutKind(t, fix, whole) {
  const w = t.split(" "), last = w[w.length - 1];
  if (t.length !== 12 || !/^[A-Z]{3,}$/.test(last)) return {kind: "none", last};
  if (fix[last]) return {kind: "known", last, to: fix[last]};
  if ((whole.get(last) || 0) >= 2) return {kind: "whole", last};
  let to = "", n = 1;
  for (const [x, c] of whole) if (c > n && x.length > last.length && x.startsWith(last)) { to = x; n = c; }
  return to ? {kind: "cut", last, to} : {kind: "unsure", last};
}
// a flagged cut stays open until TRIM_FIX completes it, the rule stops counting it as a cut, or the name leaves the register
const stillCut = (o, names, fix, whole) => names.has(o.label + "|" + o.t) && cutKind(o.t, fix, whole).kind === "cut";
// a state written before 27.10 keeps no open list: the report of that run names what it flagged
const flaggedIn = text => [...String(text).matchAll(/^- (.*): "([^"]+)" \(המילה האחרונה "/gm)].map(m => ({label: m[1], t: m[2]}));

if (process.argv.includes("--selftest")) {
  const fail = m => { console.log("selftest FAILED " + m); process.exit(1); };
  const fix = {HYBR: "HYBRID", ULTIMAT: "ULTIMATE"}, whole = new Map([["ULTIMATE", 2], ["PREMIUM", 5], ["COMPETITION", 3], ["SPORT", 4], ["SPORTLINE", 1]]);
  const k = t => { const c = cutKind(t, fix, whole); return c.kind + (c.to ? ":" + c.to : ""); };
  for (const [t, want] of [["COMFORT HYBR", "known:HYBRID"], ["PLT ULTIMATE", "whole"], ["PORT PREMIUM", "whole"], ["QUADRIFOGLIO", "unsure"], ["MPERFORMANCE", "unsure"],
    ["M COMPETITIO", "cut:COMPETITION"], ["PREMIUM SPOR", "cut:SPORT"], ["XX SPORTLINE", "unsure"], ["SPORT LUX", "none"], ["TOURING 1234", "none"]])
    if (k(t) !== want) fail(`cut rule: "${t}" is ${k(t)}, want ${want}`);
  const names = new Set(["A X 2026|M COMPETITIO", "B Y 2026|PREMIUM SPOR"]), o = [{label: "A X 2026", t: "M COMPETITIO"}, {label: "B Y 2026", t: "PREMIUM SPOR"}, {label: "C Z 2026", t: "LUXURY SPOR"}];
  if (o.filter(x => stillCut(x, names, fix, whole)).length !== 2) fail("open: two flagged cuts still in the register stay open, a name that left closes");
  if (o.filter(x => stillCut(x, names, {...fix, COMPETITIO: "COMPETITION", SPOR: "SPORT"}, whole)).length) fail("open: a cut TRIM_FIX completes is handled");
  const rep = "## קיצוצים ל-12 תווים שהטבלה לא מכירה (להוסיף ל-TRIM_FIX) (2)\n- אלפא רומיאו_אי GIULIA 2026: \"QUADRIFOGLIO\" (המילה האחרונה \"QUADRIFOGLIO\")\n" +
    "- קאדילאק ארהב\" ESCALADE IQL 2026: \"PORT PREMIUM\" (המילה האחרונה \"PREMIUM\", כנראה X)\n\n## קיצוצים שהושלמו אוטומטית (1)\n- B Y 2026: COMFORT HYBR → HYBRID";
  if (JSON.stringify(flaggedIn(rep)) !== JSON.stringify([{label: "אלפא רומיאו_אי GIULIA 2026", t: "QUADRIFOGLIO"}, {label: "קאדילאק ארהב\" ESCALADE IQL 2026", t: "PORT PREMIUM"}])) fail("the report names what it flagged: " + JSON.stringify(flaggedIn(rep)));
  console.log("selftest ok");
  process.exit(0);
}

// previous state
let prev = null;
if (PREV && fs.existsSync(PREV)) prev = JSON.parse(fs.readFileSync(PREV, "utf8"));
else if (!PREV) {
  // only a missing file (404) is a first run. Any other failed read stops here, three tries apart, so the state is not overwritten as a first
  // run's would be (deep audit 22.11 B4); the catalogue then waits for the next build, and yesterday's stays on catalog-data
  for (let i = 0; ; i++) {
    let r = null, why = "";
    try { r = await fetch(RAW, {signal: AbortSignal.timeout(30000)}); } catch (e) { why = String(e.message || e).slice(0, 100); }
    if (r && r.status === 404) break;
    if (r && r.ok) { prev = await r.json(); break; }
    if (i === 2) throw new Error("rules-state.json could not be read from catalog-data: " + (r ? "status " + r.status : why));
    await new Promise(res => setTimeout(res, 10000 * (i + 1)));
  }
}
const seen = new Set(prev ? prev.seen : []);
const first = !prev;
let prevOpen = prev && Array.isArray(prev.open) ? prev.open : [];
if (prev && !Array.isArray(prev.open)) {   // a state written before 27.10 keeps no open list: the report of that run names what it flagged
  const f = PREV.replace(/[^/]*$/, "rules-report.md");
  try { prevOpen = flaggedIn(PREV ? fs.readFileSync(f, "utf8") : await (await fetch(RAW.replace("rules-state.json", "rules-report.md"), {signal: AbortSignal.timeout(30000)})).text()); } catch {}
}

const meta = JSON.parse(fs.readFileSync(`${OUT}/meta.json`, "utf8"));
const state = {u: meta.u, seen: [], open: [], added: {}}, found = {newModels: [], newVariants: 0, cutsKnown: [], cutsAuto: [], cutsUnknown: [], cutsUnsure: [], typoTwins: [], specTwins: [], codeYears: [], parallelOnly: []};
// the words of every name under 12 characters (once per maker and name), every maker model year|name, the new 12-character names
const whole = new Map(), wholeSeen = new Set(), names = new Set(), twelve = [], allTwelve = [];
for (const cd of Object.keys(meta.makers)) {
  const idx = JSON.parse(fs.readFileSync(`${OUT}/c/${cd}.json`, "utf8")), cols = idx.cols, mk = idx.n;
  for (const [model, [f]] of Object.entries(idx.models)) {
    const rows = JSON.parse(fs.readFileSync(`${OUT}/c/${cd}/${f}.json`, "utf8")).rows.map(a => Object.fromEntries(cols.map((c, i) => [c, a[i]])));
    const mkey = `${cd}|${model}`; state.seen.push(mkey);
    const modelNew = !seen.has(mkey); if (modelNew && !first) found.newModels.push(`${mk} ${model}`);
    const byYear = new Map();
    for (const r of rows) { const y = String(r.shnat_yitzur); if (!byYear.has(y)) byYear.set(y, []); byYear.get(y).push(r); }
    for (const [y, rs] of byYear) {
      const trims = new Map();   // trim -> {rows, importers}
      for (const r of rs) { const t = String(r.ramat_gimur || "").trim().toUpperCase().replace(/\s+/g, " "); if (!trims.has(t)) trims.set(t, []); trims.get(t).push(r); }
      const label = `${mk} ${model} ${y}`, fresh = [];
      for (const [t] of trims) {
        const k = `${mkey}|${y}|${t}`; state.seen.push(k); if (!seen.has(k)) fresh.push(t);
        names.add(label + "|" + t);
        if (t.length === 12) allTwelve.push({cd, mk, model, y, t});
        if (t.length < 12 && !wholeSeen.has(cd + "|" + t)) { wholeSeen.add(cd + "|" + t); for (const x of t.split(" ")) if (/^[A-Z]{3,}$/.test(x)) whole.set(x, (whole.get(x) || 0) + 1); }
      }
      if (!fresh.length || first) continue;
      found.newVariants += fresh.length;
      // 1. 12-character cuts: judged after the loop, once every name under 12 characters is known
      for (const t of fresh) if (t.length === 12) twelve.push({label, t});
      // 2. a new name one slip away from an existing one of the same year
      for (const t of fresh) for (const o of trims.keys()) if (o !== t && !fresh.includes(o) && norm(t).length >= 5 && lev(norm(t), norm(o), 1) <= 1) found.typoTwins.push(`${label}: ${t} ~ ${o}`);
      // 3. same importer, identical spec and price, different name (the app shows them as one row)
      for (const t of fresh) for (const r of trims.get(t)) { const sk = SPEC.map(k => String(r[k] ?? "")).join("|"), imp = impName(r.shem_yevuan); for (const [o, ol] of trims) if (o !== t && ol.some(x => impName(x.shem_yevuan) === imp && SPEC.map(k => String(x[k] ?? "")).join("|") === sk)) { found.specTwins.push(`${label} (${imp}): ${t || "ריק"} = ${o || "ריק"}`); break; } }
      // 4. a year whose names look like codes (the app lists it by engine)
      const codey = [...trims.keys()].filter(t => /\d/.test(norm(t)) && norm(t).length >= 6).length; if (trims.size > 12 && codey > trims.size / 2) found.codeYears.push(`${label}: ${trims.size} גרסאות, ${codey} נראות כקוד`);
      // 5. official importer: none with 20+ cars and half the fleet (every version is parallel import or too new to count)
      // a code's count of cars sits on each of its rows (catalog-build.mjs): counted once per code and type (private, commercial), as the picker does
      const onRoad = new Map(), counted = new Set();
      for (const r of rs) { const n = impName(r.shem_yevuan), c = Number(r.mispar_rechavim_pailim) || 0; if (!n) continue; onRoad.set(n, onRoad.get(n) || 0); const k = `${r.sug_degem}|${r.degem_cd}`; if (c > 0 && !counted.has(k)) { counted.add(k); onRoad.set(n, onRoad.get(n) + c); } }
      const tot = [...onRoad.values()].reduce((a, b) => a + b, 0), top = [...onRoad.entries()].sort((a, b) => b[1] - a[1])[0];
      if (onRoad.size > 1 && !(top && top[1] >= 20 && top[1] >= tot / 2) && Number(y) >= new Date().getFullYear() - 1) found.parallelOnly.push(`${label}: ${onRoad.size} יבואנים, הגדול ${top ? top[0] + " " + top[1] : "-"} רכבים`);
    }
  }
}
for (const v of Object.values(TRIM_FIX)) for (const x of v.split(" ")) whole.set(x, Math.max(whole.get(x) || 0, 2));   // what TRIM_FIX completes to is whole
// a completion added on an earlier run that main does not have yet (its commit failed) is added again; one main has is no longer carried
for (const [k, v] of Object.entries(prev && prev.added || {})) if (!TRIM_FIX[k] && TF.valid(k, v)) { TRIM_FIX[k] = v; fixFile.fix[k] = v; state.added[k] = v; }
// a cut the rule sees, new now or flagged before: completed in trim-fix.json when the completion is confident (trim-fix.mjs), else left for a person
const autoFix = (label, t) => {
  const c = cutKind(t, TRIM_FIX, whole); if (c.kind !== "cut") return false;
  const to = TF.confident(c.last, whole, TRIM_FIX); if (!to) return false;
  TRIM_FIX[c.last] = to; fixFile.fix[c.last] = to; state.added[c.last] = to;
  found.cutsAuto.push(`${label}: ${t} → ${to}`); return true;
};
for (const {label, t} of twelve) {
  if (autoFix(label, t)) continue;
  const c = cutKind(t, TRIM_FIX, whole);
  if (c.kind === "known") found.cutsKnown.push(`${label}: ${t} → ${c.to}`);
  else if (c.kind === "cut") { found.cutsUnknown.push(`${label}: "${t}" (המילה האחרונה "${c.last}", כנראה ${c.to})`); state.open.push({label, t}); }
  else if (c.kind === "unsure") found.cutsUnsure.push(`${label}: "${t}"`);
}
for (const o of prevOpen) if (names.has(o.label + "|" + o.t)) autoFix(o.label, o.t);
if (JSON.stringify(fixFile.fix) !== fixWas) TF.write(FIX_FILE, fixFile.fix, meta.u);   // catalog.yml commits it to main
// every 12-character name, old or new, whose last word the cut rule cannot judge, once per maker and word, with the register's whole words:
// what name-match.mjs asks Claude about (trim-unsure.json; nothing here changes what the rules decide or flag)
const unsure = new Map();
for (const n of allTwelve) {
  const c = cutKind(n.t, TRIM_FIX, whole), k = n.cd + "|" + c.last;
  if (c.kind !== "unsure") continue;
  const g = unsure.get(k) || unsure.set(k, {cd: n.cd, mk: n.mk, last: c.last, n: 0, names: []}).get(k);
  g.n++; if (g.names.length < 6) g.names.push({model: n.model, y: Number(n.y), t: n.t});
}
fs.writeFileSync(`${OUT}/trim-unsure.json`, JSON.stringify({u: meta.u, words: Object.fromEntries(whole), unsure: [...unsure.values()]}));
const waiting = prevOpen.filter(o => stillCut(o, names, TRIM_FIX, whole) && !state.open.some(x => x.label === o.label && x.t === o.t));
state.open.unshift(...waiting);
if (prevOpen.length && !state.open.length) {   // every cut the last alert flagged is handled: the alert closes (a "wait" item, so quietly)
  try { const n = await (await import("./alert.mjs")).resolve(["catalog"]); console.log(n ? `closed ${n} catalog alert(s)` : "catalog alert: none open"); } catch { /* it ages out after 26 h */ }
}
fs.writeFileSync(`${OUT}/rules-state.json`, JSON.stringify(state));
const uniq = a => [...new Set(a)];
for (const k of Object.keys(found)) if (Array.isArray(found[k])) found[k] = uniq(found[k]);
const lines = [`# דוח כללי הקטלוג ${meta.u}`, first ? "ריצה ראשונה: המצב נשמר, אין השוואה." : `דגמים חדשים: ${found.newModels.length} · גרסאות חדשות (דגם+שנה+גימור): ${found.newVariants}`];
const sec = (t, a, max = 40) => { if (a.length) lines.push("", `## ${t} (${a.length})`, ...a.slice(0, max).map(x => "- " + x), ...(a.length > max ? [`- … ועוד ${a.length - max}`] : [])); };
sec("דגמים חדשים", found.newModels);
sec("קיצוצים ל-12 תווים שהטבלה לא מכירה (להוסיף ל-TRIM_FIX)", found.cutsUnknown);
sec("קיצוצים שהבוט השלים בעצמו (נוספו ל-trim-fix.json, האפליקציה מציגה אותם בלי גרסה)", found.cutsAuto);
sec("קיצוצים שסומנו קודם ועדיין מחכים ל-TRIM_FIX", waiting.map(o => `${o.label}: "${o.t}"`));
sec("קיצוצים שהושלמו אוטומטית", found.cutsKnown);
sec("שמות באורך 12 בלי ראיה לקיצוץ (המילה האחרונה לא מופיעה בשמות קצרים; בלי התראה)", found.cutsUnsure);
sec("שמות שנראים כשגיאת כתיב של שם קיים (מאוחדים אוטומטית)", found.typoTwins);
sec("שמות שונים עם מפרט ומחיר זהים אצל אותו יבואן (שורה אחת עם שני השמות)", found.specTwins);
sec("שנים שמוצגות לפי מנוע כי השמות הם קודים", found.codeYears);
sec("שנים חדשות בלי יבואן רשמי מזוהה (הכול יבוא מקביל או מעט מדי רכבים)", found.parallelOnly);
fs.writeFileSync(`${OUT}/rules-report.md`, lines.join("\n") + "\n");
console.log(lines.join("\n"));
// a Telegram line only for what needs a human: unknown cuts (rule table) and new model names to eyeball
if (!first && (found.cutsUnknown.length || found.newModels.length || found.cutsAuto.length)) {
  // the Telegram standard (tg-text.mjs, HTML): the counts in words, the English model names folded
  // a run whose only news is cuts the bot completed itself is a ✅ line. None of it is for Telegram: the data thread gets it from the morning triage
  const n = found.newModels.length, c = found.cutsUnknown.length, a = found.cutsAuto.length, known = found.cutsKnown.length + found.typoTwins.length + found.specTwins.length;
  const autoLine = a ? `${a === 1 ? "שם גימור קצוץ אחד הושלם" : `${a} שמות גימור קצוצים הושלמו`} אוטומטית, והאפליקציה מציגה ${a === 1 ? "אותו מלא" : "אותם מלאים"} בלי גרסה חדשה.` : "";
  const msg = tgMsg({ kind: c ? "today" : n ? "info" : "done", area: "data", title: c ? `נמצאו ${c} שמות דגם קצוצים שהכללים לא מכירים` : n ? `נמצאו ${n} דגמים חדשים במאגר` : "שמות גימור קצוצים הושלמו אוטומטית",
    text: [n && c ? `בנוסף נמצאו ${n} דגמים חדשים במאגר.` : "", c ? "הבוחר יציג אותם בשם קצוץ עד שיתווסף להם כלל." : n ? "הבוחר כבר מציג אותם." : "", autoLine, `הכללים הקיימים טיפלו ב-${known} מקרים נוספים (${meta.u}).`].filter(Boolean).join(" "),
    what: c ? "כלום. זה עובר לבד לטיפול בשרשור \"נתונים ואמינות\", ועדכון יגיע כשזה מטופל." : "",
    raw: [a ? `auto: ${found.cutsAuto.slice(0, 6).join(" | ")}` : "", n ? `new models: ${found.newModels.slice(0, 8).join(", ")}${n > 8 ? "…" : ""}` : "", c ? `unknown cuts: ${found.cutsUnknown.slice(0, 6).join(" | ")}` : ""].filter(Boolean).join("; ") }) + "\n🔗 https://github.com/ddsabag/vehicle-app/blob/catalog-data/rules-report.md";
  fs.writeFileSync(`${OUT}/rules-alert.txt`, msg);
}
