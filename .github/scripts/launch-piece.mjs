// One "השקה בנתונים" piece for the magazine (magazine plan, stage 2, 23.11.2026; Dudu chose autonomous publishing on 23.11 20:16 UTC):
// a row of magazine/launches.json -> magazine/<slug>/index.html, through the shared template (magazine-page.mjs, kind "launch").
// The parts and where each comes from:
//   data part     only our data: market.json (monthly deliveries of the competitors, the maker's share in the same months of each year, the
//                 body type's share) and model/stats.json (active cars, open recalls per 1,000). Fixed wording, built any day (T-7 too: --data).
//   fact sheet    only the official release at the row's source_url (the maker's or the importer's own domain, launches.json official_domains),
//                 fetched at run time. Claude lists its facts; a fact is kept only when its quote is in the release and its numbers are too.
//                 The sheet keeps the URL, the fetch time, a hash of the text and the facts; never the release text itself.
//   launch text   Claude (the shared helper claude.mjs, the magazine's model) writes the title, the dek, the launch paragraph and "בקצרה" from
//                 the fact sheet and the data, in Hebrew, with neutral forms, nothing judgmental about importers or dealers (they are customers),
//                 "ייתכן" and never "זכאי".
// Gates (every one must pass to publish; the gates report lists each with its detail):
//   kill-switch   the autopilot's SEO zone is "on" in the public mirror (branch autopilot, log.json: "עצור אוטומציה" sets it to observe)
//   cap           at most 3 launch pieces a month (posts.json, section launch)
//   source        an https source_url on an official domain, fetched now
//   facts         at least 3 facts kept from the release
//   draft         Claude answered with a draft
//   numbers       every number in the text is in the fact sheet or in our data (magazine-ai.mjs allowedNumbers/unknownNumber, and misplaced()
//                 for the delivery counts by their names)
//   words         none of magazine-ai.mjs FORBIDDEN_WORDS, nor the launch list below (judgmental words, "זכאי")
//   review        a second, separate Claude call reads the draft against the fact sheet and the data: {ok, issues[{kind, text}]}; a fact, tone or language issue holds the piece, a style note goes back to the writer once
//   seo           seo-check.mjs on the built page (--page)
//   images        the article shows its own image (Dudu 3.12.2026: "כל כתבה עולה עם תמונה מותאמת"): a ledger entry for its page, and every
//                 <img> of the page is in magazine/images-ledger.json. No image yet: the piece is held until the SEO thread adds one
// No key, no SDK, AI=off, or any failed gate: the piece is held (launches.json status held, with the reason) and the workflow keeps the
// draft on a branch and tells Dudu through alert.mjs. All gates passed: published like the other articles (posts.json, rebuildAll), and the
// workflow's check-and-publish step pushes it and sends the silent notice with the unpublish link.
// run: node launch-piece.mjs <slug> [--dry] [--data]
//   --dry   writes out/launch-<slug>.html, out/launch-<slug>-gates.json and out/launch-<slug>-facts.json only; no site file, launches.json untouched
//   --data  only the data part, as JSON on stdout (the T-7 build)
//   node launch-piece.mjs --selftest   offline, through a fake API
import fs from "node:fs";
import crypto from "node:crypto";
import {execFileSync} from "node:child_process";
import {SITE, esc, article, rebuildAll, sectionOf} from "./magazine-page.mjs";
import {MODEL, EFFORT, FORBIDDEN_WORDS, allowedNumbers, unknownNumber, misplaced} from "./magazine-ai.mjs";
import {client, ask, answer} from "./claude.mjs";
import {load, save, CAL, domainsOf} from "./launch-detect.mjs";
import {byNewest} from "./posts-order.mjs";
import {STYLE_RULES, styleCheck, pretty, GLUED} from "./magazine-style.mjs";
export {pretty};

export const CAP = 3;
// beyond FORBIDDEN_WORDS: words that judge a maker, importer or dealer, hype, and "זכאי" (an entitlement only an authority grants: "ייתכן")
export const LAUNCH_WORDS = ["זכאי", "מאכזב", "אכזבה", "כישלון", "נכשל", "יקר מדי", "מופקע", "מטורף", "הפתעה", "מדהים", "חובה", "זינק", "קרס", "צנח", "שבר שיא", "הכי טוב", "הטוב ביותר", "מציאה", "עוקץ", "תרגיל"];
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const fmt = n => Math.round(n).toLocaleString("en-US");
const pct1 = x => Math.round(x * 10) / 10;
const norm = s => String(s || "").replace(/[\s\-]/g, "").toUpperCase();

// ---- the data part, from market.json and model/stats.json only. market.json holds one row for each model and each maker (byModel, byMaker in market-intel.mjs), under one of
// their names: idOf ("maker|NAME") and makerId (maker) find the row by any of them
export function dataPart(r, {M, S, slugs, brandLabel = x => x, idOf = x => x, makerId = x => x}) {
  const byId = new Map(Object.keys(M.models).map(k => [idOf(k), k])), keyOf = k => k && (M.models[k] ? k : byId.get(idOf(k)) || null);
  const keys = Object.keys(M.months).sort(), last = keys[keys.length - 1], Y = +last.slice(0, 4), L = +last.slice(4);
  const ym = (y, m) => `${y}${String(m).padStart(2, "0")}`, months = Array.from({length: L}, (_, i) => ym(Y, i + 1));
  const sumOf = (obj, y) => Array.from({length: L}, (_, i) => (obj || {})[ym(y, i + 1)] || 0).reduce((a, b) => a + b, 0);
  const slugOf = key => { const [mk, md] = key.split("|"); const e = Object.entries(slugs).find(([k]) => { const [a, b] = k.split("|"); return a === mk && norm(b) === norm(md); }); return e ? e[1] : null; };
  const statOf = sl => (S.models || []).find(m => m.slug === sl) || null;
  // a model's display name: the maker's display name and the model, without the maker twice ("MAZDA CX-5" of מזדה is "מאזדה CX-5")
  const nameOf = key => {
    const [mk0, md0] = key.split("|"), own = makerId(mk0) === makerId(r.maker), mk = own && r.maker_display ? r.maker_display : brandLabel(mk0);
    const en = own && r.maker_en ? r.maker_en.toUpperCase() : "", md = en && String(md0).toUpperCase().startsWith(en + " ") ? String(md0).slice(en.length + 1) : md0;
    return [/^[A-Za-z]/.test(mk) && String(md).toUpperCase().startsWith(mk.toUpperCase()) ? "" : mk, pretty(md)].filter(Boolean).join(" ");
  };
  const competitors = (r.competitors || []).map(keyOf).filter(Boolean).map(k => {
    const per = months.map(m => M.models[k][m] || 0), ytd = per.reduce((a, b) => a + b, 0), peakI = per.indexOf(Math.max(...per));
    const sl = slugOf(k), st = sl ? statOf(sl) : null;
    const lastN = per[L - 1], rank = lastN ? Object.values(M.models).filter(v => (v[months[L - 1]] || 0) > lastN).length + 1 : null;
    return {key: k, name: nameOf(k), slug: sl, monthly: per, ytd, latest_month: lastN, rank_latest_month: rank, peak: per[peakI], peak_month: MONTHS[peakI], months_with_deliveries: per.filter(x => x > 0).length,
      active: st ? st.act : null, recalls_open_per_1000: st ? st.rcPer : null};
  });
  const years = [...new Set(keys.map(k => +k.slice(0, 4)))].filter(y => y < Y && keys.includes(ym(y, L))).concat(Y);
  const mk = M.makers[r.maker] ? r.maker : Object.keys(M.makers).find(k => makerId(k) === makerId(r.maker)) || null;
  const maker = mk ? {name: r.maker_display || brandLabel(mk), by_year: years.map(y => { const n = sumOf(M.makers[mk], y), t = sumOf(M.months, y); return {year: y, deliveries: n, share_percent: t ? pct1(n / t * 100) : 0}; })} : null;
  if (maker) {
    const own = Object.entries(M.models).filter(([k]) => makerId(k.split("|")[0]) === makerId(mk)).map(([k, v]) => ({key: k, name: nameOf(k), ytd: sumOf(v, Y)})).sort((a, b) => b.ytd - a.ytd);
    const tot = maker.by_year[maker.by_year.length - 1].deliveries;
    if (own[0] && tot) maker.top_model = {name: own[0].name, ytd: own[0].ytd, share_of_maker_percent: Math.round(own[0].ytd / tot * 100)};
  }
  const body = r.segment && r.segment.body && M.bodies[r.segment.body] ? (() => { const n = sumOf(M.bodies[r.segment.body], Y), t = sumOf(M.months, Y); return {type: r.segment.body, ytd: n, share_percent: t ? Math.round(n / t * 100) : 0}; })() : null;
  const ownKey = keyOf(r.market_key), own = ownKey ? {name: nameOf(ownKey), ytd: sumOf(M.models[ownKey], Y)} : null;
  return {as_of: {year: Y, month: L, label: `${MONTHS[L - 1]} ${Y}`, through: `מינואר עד ${MONTHS[L - 1]} ${Y}`, market_updated: M.updated, stats_updated: S.updated,
      definitions: {deliveries: "new private cars delivered in Israel (first registration in the Ministry of Transport registers); every share is of all those deliveries", by_year: `each year counts the same months, January to ${MONTHS[L - 1]}, so the years compare`, recalls_open_per_1000: "cars on the road with an open recall, per 1,000 active cars of the model"}},
    total_ytd: sumOf(M.months, Y), recalls_per: 1000, competitors, maker, body, model_itself: own};
}

// what the writer and the second reading get: only the figures a launch piece may use (docs/magazine-writing-rules.md, section 5)
const RANKS = ["", "הנמסר ביותר", "השני", "השלישי", "הרביעי", "החמישי", "השישי", "השביעי", "השמיני", "התשיעי", "העשירי"];
export function launchData(d) {
  const by = d.maker ? d.maker.by_year : [], now = by[by.length - 1], first = by.length > 1 ? by[0] : null;
  return {as_of: {label: d.as_of.label, period: d.as_of.through, period_also_written: "מתחילת השנה"}, definitions: {deliveries: d.as_of.definitions.deliveries, same_months_earlier: d.as_of.definitions.by_year},
    competitors_basis: "these models are the new car's direct competitors, in its own segment (a given: state it plainly, never say who listed them)",
    competitors: d.competitors.map(c => ({name: c.name, deliveries_in_period: c.ytd,
      ...(c.latest_month ? {deliveries_latest_month: c.latest_month} : {}), ...(c.rank_latest_month && c.rank_latest_month <= 10 ? {rank_latest_month_among_all_models: RANKS[c.rank_latest_month]} : {})})),
    maker: d.maker ? {name: d.maker.name, deliveries_in_period: now.deliveries, share_percent: now.share_percent,
      ...(first ? {same_months_earlier: {year: first.year, deliveries: first.deliveries, share_percent: first.share_percent}} : {})} : null,   // the maker's best-selling model is another car: off the subject of a launch piece, so the writer does not get it
    body_type: d.body ? {type: d.body.type, share_percent: d.body.share_percent} : null};
}

// ---- the release: fetched now, only from an official domain; its text is read here and never stored
export function officialHost(url, r, cal) {
  let host; try { const u = new URL(url); if (u.protocol !== "https:") return ""; host = u.hostname.toLowerCase(); } catch { return ""; }
  const doms = domainsOf(cal, r);
  return doms.some(d => host === d || host.endsWith("." + d)) ? host : "";
}
export const textOf = html => String(html).replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ").replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, "\n").replace(/<[^>]+>/g, " ")
  .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d))
  .replace(/[ \t ]+/g, " ").replace(/\s*\n\s*/g, "\n").trim();
async function fetchRelease(url, fetcher = fetch) {
  const r = await fetcher(url, {signal: AbortSignal.timeout(30000), headers: {"user-agent": "luchit-magazine/1 (+https://luchit.app/magazine/about/)"}});
  if (!r.ok) throw new Error("HTTP " + r.status);
  return textOf(await r.text()).slice(0, 40000);
}

const FACTS_SCHEMA = {type: "object", additionalProperties: false, required: ["importer", "release_date", "facts"], properties: {
  importer: {type: "string"}, release_date: {type: "string"},
  facts: {type: "array", items: {type: "object", additionalProperties: false, required: ["label", "value", "quote"], properties: {label: {type: "string"}, value: {type: "string"}, quote: {type: "string"}}}}}};
const FACTS_SYSTEM = `You read the official release of a car launch in Israel and list its facts for a data magazine. Only what the release itself states: price, trims, range, battery, charging, power, warranty, safety equipment, dates, who imports it, which models the release names as its competitors. No opinion, no marketing claims (no "the best", "revolutionary"), nothing from your own knowledge.
For each fact give: label (1-3 Hebrew words, such as "מחיר התחלתי", "טווח מוצהר", "אחריות לסוללה"; a driving range is always labelled "טווח מוצהר", with the trim in the label when there are two), value (at most 30 characters, in Hebrew, with the numbers exactly as the release writes them and their units: "עד 484 ק״מ"), and quote (the exact words of the release it comes from, copied character for character, at most 120 characters). A fact whose quote is not an exact copy is discarded by an automatic check, and so is a fact with a number that is not in its quote.
importer: the importer's name as the release gives it, or an empty string. release_date: the release's date as YYYY-MM-DD, or an empty string. At most 12 facts.`;
export async function factSheet(api, {url, text, fetchedAt}) {
  const out = {url, fetched_at: fetchedAt, sha256: crypto.createHash("sha256").update(text).digest("hex"), importer: "", release_date: "", facts: [], dropped: 0, why: ""};
  const r = await ask(api, {model: MODEL, max_tokens: 8000, thinking: {type: "adaptive"}, output_config: {effort: EFFORT, format: {type: "json_schema", schema: FACTS_SCHEMA}},
    system: FACTS_SYSTEM, messages: [{role: "user", content: `The release, from ${url}:\n<release>\n${text}\n</release>`}]});
  if (r.error) { out.why = r.error.why; out.key = r.error.key; return out; }
  const a = answer(r.msg); if (!a.text) { out.why = a.why; return out; }
  let j; try { j = JSON.parse(a.text); } catch { out.why = "not JSON"; return out; }
  const flat = s => String(s).replace(/\s+/g, " ").trim(), body = flat(text), bodyNums = allowedNumbers(text);
  for (const f of (j.facts || []).slice(0, 12)) {
    const q = flat(f.quote || ""), nums = [...String(f.value || "").matchAll(/\d[\d,.]*\d|\d/g)].map(m => m[0].replace(/,/g, ""));
    if (!q || !body.includes(q) || nums.some(n => !bodyNums.has(n) || !q.replace(/,/g, "").includes(n))) { out.dropped++; continue; }
    out.facts.push({label: flat(f.label).slice(0, 40), value: flat(f.value).replace(/₪ ?(\d[\d,.]*)/g, "$1 ₪").slice(0, 80)});   // "₪ 179,900" is written as everywhere on the site
  }
  out.importer = flat(j.importer || "").slice(0, 60); out.release_date = /^\d{4}-\d{2}-\d{2}$/.test(j.release_date || "") ? j.release_date : "";
  return out;
}

// ---- Claude's launch text, from the fact sheet and the data
const DRIVE_H = ["מנוע, טווח וטעינה", "מנוע וצריכת דלק", "מנוע וביצועים"];
const DRAFT_SCHEMA = {type: "object", additionalProperties: false, required: ["title", "dek", "lead_p", "cards", "drive_h", "drive_p", "equip_p", "segment_p", "maker_p", "tldr"], properties: {
  title: {type: "string"}, dek: {type: "string"}, lead_p: {type: "string"}, cards: {type: "array", items: {type: "integer"}}, drive_h: {type: "string", enum: DRIVE_H},
  drive_p: {type: "string"}, equip_p: {type: "string"}, segment_p: {type: "string"}, maker_p: {type: "string"}, tldr: {type: "array", items: {type: "string"}}}};
export const DRAFT_SYSTEM = `You write a launch news piece for the magazine of לוחית (luchit.app), an Israeli site that checks cars by licence plate and publishes data journalism on the Israeli car market. A launch piece is about the car: what it is, what it costs, what it offers, as a motoring news desk would write it from the importer's official page, 350 to 600 words in all. The magazine's own data comes in once, in the paragraph on the segment the car enters. You get the fact sheet of the official page and a small set of figures from the Ministry of Transport's open data. Write:
- title: at most 65 characters: the maker and model as named in the facts, "בישראל", and the entry price with at most one more key figure ("מאזדה CX-6e בישראל: טווח מוצהר של עד 484 ק״מ, מ-179,900 שקל"). No question, no hype.
- dek: one sentence, at most 160 characters, for search results: what the car is and its two key figures. It is not worded like lead_p.
- lead_p: 2 or 3 sentences: the importer and its role ("דלק מוטורס, יבואנית מאזדה"), what the car is, the entry price, extra fees when the fact sheet gives them, the number of trim levels.
- cards: the positions (from 0) of up to 4 facts of the fact sheet to show as cards: the price first, then the declared range or fuel consumption, power, charging.
- drive_h: the heading that fits the car. drive_p: 2 to 4 sentences on the motor, the declared range or consumption and charging, in two short paragraphs when long (a blank line between them).
- equip_p: 1 to 3 sentences on equipment, safety and warranty, only what the fact sheet gives. An empty string when it gives nothing.
- segment_p: 2 or 3 sentences: which segment the car joins and who is already there, with ONE figure from the data for each competitor, standing by its name (the deliveries in the period, or its rank and count in the latest month). This is the paragraph only this magazine can write: make each figure tell the reader something about the field the new car enters.
- maker_p: 1 or 2 sentences on where the maker stands as it launches this car, from the data, as plain fact with no verdict; its first words tie it to the launch ("מאזדה מגיעה להשקה עם..."). An empty string when the data has no maker.
- tldr: exactly 3 sentences, each under 160 characters, three different points (the launch and price, the key specification, the field), none worded like a sentence of the body.
An automatic check discards the draft, without exceptions, when:
1. A number in digits is not in the fact sheet or the data exactly as given (thousands commas allowed). Never compute anything new: no differences, sums, ratios or roundings that are not given. Ranks come from the data as words.
2. A delivery count does not stand right by its own model's name.
3. Any of these strings appears, even inside a longer word: ${[...FORBIDDEN_WORDS, ...LAUNCH_WORDS].join(", ")}.
4. A style rule below is broken: a repeated sentence, a sentence over 30 words, a sentence crowded with numbers, stiff wording.
${STYLE_RULES}
The period of the data is written once in full and then varied ("מתחילת השנה", "השנה") without its year; a competitor gets its own sentence when two counts would crowd one. The maker's earlier-year figure appears only as a comparison inside the sentence that gives this year's figure ("לעומת 17,347 באותם חודשים ב-2022").
Every figure names its own period in its own sentence ("באוקטובר", "מינואר עד אוקטובר"); never "באותה תקופה" after a sentence about another period. The car is "הדגם" or "הרכב", masculine, all through the piece.
Also: write nothing the fact sheet or the data does not state, and nothing from your own knowledge of the car, the maker or the market. Past tense for what happened. No exclamation marks, no emoji, no English words other than names. Do not mention websites or how the text was written.`;
export function draftRequest(row, facts, data, prev = "", old = null) {
  return {model: MODEL, max_tokens: 16000, thinking: {type: "adaptive"}, output_config: {effort: EFFORT, format: {type: "json_schema", schema: DRAFT_SCHEMA}}, system: DRAFT_SYSTEM,
    messages: [{role: "user", content: `The launch: ${row.maker_display || row.maker} ${row.model}${row.importer ? `, importer ${row.importer}` : ""}.\n<fact_sheet>\n${JSON.stringify({importer: facts.importer, release_date: facts.release_date, facts: facts.facts}, null, 1)}\n</fact_sheet>\n<data>\n${JSON.stringify(data, null, 1)}\n</data>` + (old ? `\n\nYour draft below was read by the magazine's editor, who found these problems:\n${prev}\nFix each one, keep what was right, and return all the fields.\n<draft>\n${JSON.stringify(old, null, 1)}\n</draft>` : prev ? `\n\nYour previous draft was discarded by the automatic check: ${prev}. Write all the fields again and keep every rule.` : "")}]};
}
const REVIEW_SCHEMA = {type: "object", additionalProperties: false, required: ["ok", "issues"], properties: {ok: {type: "boolean"}, issues: {type: "array", items: {type: "object", additionalProperties: false, required: ["kind", "text"], properties: {kind: {type: "string", enum: ["fact", "tone", "language", "style"]}, text: {type: "string"}}}}}};
// a fact, tone or language problem holds the piece; a style note goes back to the writer once and does not hold it (the program checks the measurable style rules)
export const blocking = issues => issues.filter(x => x.kind !== "style");
const issueText = x => `${x.kind}: ${x.text}`;
export const REVIEW_SYSTEM = `You are the fact checker and the tone editor of the magazine of לוחית (luchit.app). You get the fact sheet of an official car launch release, the magazine's own data, and the full text of an article about to be published on its own, with no other person reading it first. Read every sentence and report:
- a factual error: a claim, number or name that the fact sheet or the data does not support, or supports differently; a figure given to the wrong model; anything stated as fact that is not in either;
- tone: any wording that judges, praises or criticises the maker, the importer or dealers (they are the magazine's partners), hype, causes or forecasts, "זכאי" where "ייתכן" belongs, or addressing the reader;
- clumsy or wrong Hebrew that a reader would stumble on, and a sentence repeated almost word for word inside the body.
- a number or a paragraph that does not serve the launch: data with no stated link to this car or the field it enters.
- a break of the magazine's writing rules, given below.
The article's parts are marked in [brackets]. The summary box and the fact cards restate the body's main facts by design: that is not a repetition. Each heading is on its own line. A zero in the data is the figure as given. The data's competitors are the car's direct competitors, as its competitors_basis says. The maker's standing in the market belongs in the piece when its sentence ties it to the launch, and so does a comparison with the same months of an earlier year inside that sentence. The closing part "מה נבדוק בהמשך" is the magazine's own fixed notice of what it will follow, not a claim about the car: do not report it.
${STYLE_RULES}
Answer as JSON. issues lists each problem as {kind, text}: text is one short Hebrew sentence that quotes the words at fault, and kind is
- "fact" for a factual error as described above, a figure with no support, or a sentence that misleads the reader about the car, its price or the market;
- "tone" for judging, praise, criticism, hype, a cause or a forecast, "זכאי", or addressing the reader;
- "language" for Hebrew that is wrong: a grammar or agreement error, a broken or unclear sentence, a sentence repeated word for word;
- "style" for everything else: a break of the writing rules that leaves the text correct and clear (too many numbers in a sentence, a repeated sentence pattern, a number that could be left out, a detail that could be clearer).
A piece with a fact, tone or language problem is not published; a style note goes back to the writer. Be strict about facts and tone: when in doubt, report it. ok is true only when no issue is of kind fact, tone or language.`;
export function reviewRequest(facts, data, text) {
  return {model: MODEL, max_tokens: 8000, thinking: {type: "adaptive"}, output_config: {effort: EFFORT, format: {type: "json_schema", schema: REVIEW_SCHEMA}}, system: REVIEW_SYSTEM,
    messages: [{role: "user", content: `<fact_sheet>\n${JSON.stringify({importer: facts.importer, release_date: facts.release_date, facts: facts.facts}, null, 1)}\n</fact_sheet>\n<data>\n${JSON.stringify(data, null, 1)}\n</data>\n<article>\n${text}\n</article>`}]};
}

// ---- the text checks (the numbers and words gates), shared by the draft loop and the final gates
export function textCheck(a, facts, data, full = data) {
  if (!a || typeof a !== "object") return "no draft";
  for (const f of ["title", "dek", "lead_p", "drive_p", "segment_p"]) if (typeof a[f] !== "string" || !a[f].trim()) return "missing " + f;
  for (const f of ["equip_p", "maker_p"]) if (typeof a[f] !== "string") return "missing " + f;
  if (!DRIVE_H.includes(a.drive_h)) return "bad drive_h";
  if (!Array.isArray(a.cards) || a.cards.length > 4 || a.cards.some(i => !Number.isInteger(i) || !facts.facts[i]) || new Set(a.cards).size !== a.cards.length) return "bad cards";
  if (!Array.isArray(a.tldr) || a.tldr.length !== 3 || a.tldr.some(x => typeof x !== "string" || !x.trim() || x.length > 180)) return "bad tldr";
  if (a.title.length > 65) return "title over 65 characters";
  if (a.dek.length > 160) return "dek over 160 characters";
  const fields = proseOf(a), gl = fields.join("\n").match(GLUED); if (gl) return "no hyphen between a Hebrew letter and a Latin name: " + gl[0];   // the seo gate refuses the page for it
  return wordsCheck(fields.join(" ")) || numbersCheck(fields, facts, data, fields, full) || styleCheck(partsOf(a));
}
export const proseOf = a => [a.title, a.dek, a.lead_p, a.drive_p, a.equip_p, a.segment_p, a.maker_p, ...a.tldr].filter(Boolean);
const partsOf = a => [{name: "dek", text: a.dek}, {name: "tldr", text: a.tldr.join("\n")}, {name: "lead_p", text: a.lead_p}, {name: "drive_p", text: a.drive_p}, {name: "equip_p", text: a.equip_p}, {name: "segment_p", text: a.segment_p}, {name: "maker_p", text: a.maker_p}];
const WORDS = new RegExp([...FORBIDDEN_WORDS, ...LAUNCH_WORDS].join("|"));
export const wordsCheck = t => { const m = String(t).match(WORDS); return m ? "forbidden wording " + m[0] : ""; };
// texts: every number must be known; prose (Claude's fields, default texts): each delivery count also stands by its own name (the data
// part's tables put counts of several models side by side, so they are not read for that)
export function numbersCheck(texts, facts, data, prose = texts, full = data) {
  const allowed = allowedNumbers(facts && facts.facts, facts && facts.release_date, data);
  for (const t of texts) { const u = unknownNumber(t, allowed); if (u) return "unknown number " + u; }
  // the delivery counts stand by their own names: misplaced() of the monthly article, with the competitors as its "models"
  const mp = {top_models: (full.competitors || []).flatMap(c => [{model: c.name, deliveries: c.ytd ?? c.deliveries_in_period}, {model: c.name, deliveries: c.latest_month ?? c.deliveries_latest_month}].filter(x => x.deliveries)), top_makers: data.maker ? [{maker: data.maker.name, deliveries: data.maker.by_year ? data.maker.by_year[data.maker.by_year.length - 1].deliveries : data.maker.deliveries_in_period}] : [], top_body_types: []};
  for (const t of prose) { const w = misplaced(mp, t); if (w) return "count " + w; }
  return "";
}

// ---- the page
const paras = t => String(t || "").split(/\n\s*\n/).map(x => x.trim()).filter(Boolean).map(x => `<p>${prPlain(x)}</p>`).join("");
const prPlain = t => esc(t).replace(/(?<![\d.])1%/g, "אחוז אחד").replace(/(\d+(?:\.\d+)?)%/g, "$1 אחוזים");
const pctHe = n => +n === 1 ? "אחוז אחד" : `${n} אחוזים`;
// the closing line: what the magazine will follow once the first deliveries are in the registers. The piece carries no table: the monthly
// figures, the recall rates and the multi-year shares belong to the data articles and the model pages (docs/magazine-writing-rules.md, section 5)
export function dataHtml() {   // only what happens by itself: no promise of a return to this article
  return `<h2>מה נבדוק בהמשך</h2><p>כשהמסירות הראשונות יירשמו במאגרי משרד התחבורה, הן ייכללו בסיכום החודשי של שוק הרכב במגזין. כשיהיו מספיק רכבים מהדגם על הכביש, ייפתח לו גם עמוד נתונים.</p>`;
}
// the competitors' names in Claude's paragraph link to their model pages (the first mention of each)
const linked = (htmlText, d) => d.competitors.reduce((h, c) => c.slug && h.includes(esc(c.name)) ? h.replace(esc(c.name), `<a href="${SITE}model/${c.slug}/">${esc(c.name)}</a>`) : h, htmlText);
// the plain text of the data part, for the review pass and the numbers gate
// block tags end a line (a heading never runs into its paragraph); inline tags vanish (no space before a comma after a link)
export const plainOf = html => String(html).replace(/<\/?(?:h[1-6]|p|li|tr|div|table|thead|tbody|br)\b[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/ *\n[\s|]*/g, "\n").trim();

export function page(row, d, facts, draft, {published, updated} = {}) {
  const name = `${row.maker_display || row.maker} ${row.model}`;
  // with no draft there is no piece: the page is the bare frame and the draft gate holds it
  const a = draft || {title: `${name} בישראל`, dek: `${name} בישראל: פרטי ההשקה לפי ההודעה הרשמית של היבואנית.`, lead_p: "", cards: [], drive_h: "", drive_p: "", equip_p: "", segment_p: "", maker_p: "", tldr: [`הנתונים נכונים ל${d.as_of.label}.`]};
  const imp = facts && facts.importer || row.importer || "היבואנית";
  const picked = facts ? (a.cards || []).map(i => facts.facts[i]).filter(Boolean) : [];
  const cards = picked.length ? `<div class="facts">${picked.map(f => `<div class="fact"><small>${esc(f.label)}</small><strong>${esc(f.value)}</strong></div>`).join("")}</div><p class="fnote">לפי ${esc(imp)}.</p>` : "";
  const hero = picked[0] ? `<div class="hero"><small>${esc(picked[0].label)}</small><strong>${esc(picked[0].value)}</strong><em>לפי ${esc(imp)}</em></div>` : "";
  const body = `\n${paras(a.lead_p)}${cards}${a.drive_p ? `<h2>${esc(a.drive_h)}</h2>${paras(a.drive_p)}` : ""}${a.equip_p ? `<h2>אבזור ואחריות</h2>${paras(a.equip_p)}` : ""}${a.segment_p ? `<h2>לאן הוא נכנס</h2>${linked(paras(a.segment_p), d)}${paras(a.maker_p)}` : ""}\n${draft ? dataHtml(row, d) : ""}\n`;
  const importer = facts && (facts.importer || row.importer) || row.importer || "היבואן";
  const src = row.source_url ? `${row.source_kind === "model_page" ? "עמוד הדגם באתר" : "הודעת"} ${esc(importer)}, <a href="${esc(row.source_url)}" rel="nofollow noopener">${esc(new URL(row.source_url).hostname.replace(/^www\./, ""))}</a>${facts && facts.release_date ? ` (${facts.release_date.split("-").reverse().join(".")})` : ""}. נתוני המסירות: מאגרי משרד התחבורה ב-data.gov.il, נכון ל<bdi>${esc(d.as_of.label)}</bdi>.`
    : `מאגרי משרד התחבורה ב-data.gov.il, נכון ל<bdi>${esc(d.as_of.label)}</bdi>.`;
  const html = article({slug: row.slug, section: "launch", title: a.title, desc: a.dek, published, updated, og: row.og || null, hero, tldr: a.tldr.map(prPlain), body, source: src});
  return {html, title: a.title, dek: a.dek, text: [`[כותרת] ${a.title}`, `[כותרת משנה] ${a.dek}`, "[תיבת סיכום \"בקצרה\"]", ...a.tldr, ...(picked.length ? ["[כרטיסי עובדות]", ...picked.map(f => `${f.label}: ${f.value}`)] : []), "[גוף הכתבה]", a.lead_p,
    a.drive_p && a.drive_h, a.drive_p && a.drive_p.replace(/\n\s*\n/g, "\n"), a.equip_p && "אבזור ואחריות", a.equip_p, a.segment_p && "לאן הוא נכנס", a.segment_p, a.maker_p, draft ? plainOf(dataHtml(row, d)) : ""].filter(Boolean).join("\n")};
}

// ---- the gates that read the outside world
export async function killSwitch(env = process.env, fetcher = fetch) {
  let j;
  try { j = env.AUTOPILOT_LOG ? JSON.parse(fs.readFileSync(env.AUTOPILOT_LOG, "utf8")) : await (await fetcher("https://raw.githubusercontent.com/ddsabag/vehicle-app/autopilot/log.json", {signal: AbortSignal.timeout(15000)})).json(); }
  catch (e) { return {ok: false, detail: "the autopilot mirror (branch autopilot, log.json) could not be read, so the switch is taken as stopped"}; }
  const m = (j.modes || {}).SEO || "";
  return m === "on" ? {ok: true, detail: "SEO zone on"} : {ok: false, detail: `SEO zone is "${m || "unknown"}" (the "עצור אוטומציה" switch)`};
}
export function capGate(posts, slug, now = new Date()) {
  const mon = now.toISOString().slice(0, 7), n = posts.filter(p => p.slug !== slug && sectionOf(p).id === "launch" && String(p.date).slice(0, 7) === mon).length;
  return n < CAP ? {ok: true, detail: `${n} launch piece(s) this month, the cap is ${CAP}`} : {ok: false, detail: `the monthly cap of ${CAP} launch pieces is reached (${n})`};
}
export function imagesGate(html, ledger) {
  // the article itself (its <main>, as seo-check reads it): the site header's logo is not an article image
  const main = (String(html).replace(/<script[\s\S]*?<\/script>/g, "").match(/<main\b[\s\S]*?<\/main>/) || [html])[0];
  const ok = new Set((ledger.images || []).map(x => x.url)), bad = [...main.matchAll(/<img\b[^>]*\bsrc="([^"]+)"/g)].map(m => m[1]).filter(u => !ok.has(u));
  if (bad.length) return {ok: false, detail: "images not in magazine/images-ledger.json: " + bad.join(", ").slice(0, 200)};
  // Dudu 3.12.2026: every article goes up with its own image (the ledger entry whose page is the article: magazine-page.mjs photoOf)
  return /<figure class="mimg"><img\b/.test(main) ? {ok: true, detail: "the article's own image, from the ledger"} : {ok: false, detail: "no image for this article yet (magazine/images-ledger.json has no entry for its page): every article goes up with its own image"};
}
// held only for its image (every other gate passed; seo-check's only errors are the missing image): the workflow sends the quiet "waits for its image" notice
export const imageOnly = gates => { const f = gates.filter(x => !x.ok);
  return f.length > 0 && f.some(x => x.gate === "images") && f.every(x => x.gate === "images" && /^no image for this article yet/.test(x.detail) || x.gate === "seo" && x.detail.replace(/^seo-check: /, "").split("; ").every(e => /without its own image/.test(e))); };
export function seoGate(html, slug) {
  fs.mkdirSync("out", {recursive: true}); const f = `out/.seo-${slug}.html`; fs.writeFileSync(f, html);
  try { execFileSync("node", [".github/scripts/seo-check.mjs", "--page", f, "--as", `magazine/${slug}/index.html`], {stdio: "pipe"}); return {ok: true, detail: "seo-check: 0 errors on the page"}; }
  catch (e) { const out = String(e.stdout || "").split("\n").filter(l => l.startsWith("ERROR")).slice(0, 5).join("; "); return {ok: false, detail: "seo-check: " + (out || "failed").slice(0, 300)}; }
  finally { try { fs.unlinkSync(f); } catch {} }
}

// ---- one run
// how the names of market.json are read in a real run
const naming = async () => { const {brandLabel, makeOf} = await import("./brands.mjs"), {modelNames} = await import("./market-intel.mjs"); return {brandLabel, idOf: modelNames().idOf, makerId: k => brandLabel(makeOf(k))}; };
export async function build(slug, {dry = false, env = process.env, api = null, fetcher = fetch, now = new Date()} = {}) {
  const cal = load(), row = cal.launches.find(r => r.slug === slug);
  if (!row) throw new Error("no launch row " + slug);
  const M = JSON.parse(fs.readFileSync("market.json", "utf8")), S = JSON.parse(fs.readFileSync("model/stats.json", "utf8")), slugs = JSON.parse(fs.readFileSync("model/slugs.json", "utf8"));
  const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")), ledger = JSON.parse(fs.readFileSync("magazine/images-ledger.json", "utf8"));
  const data = dataPart(row, {M, S, slugs, ...await naming()});
  const slim = launchData(data);
  const gates = [], g = (gate, r) => { gates.push({gate, ...r}); return r.ok; };
  g("kill-switch", await killSwitch(env, fetcher));
  g("cap", capGate(posts, slug, now));
  // the release and the fact sheet
  let facts = null, text = "";
  const host = row.source_url ? officialHost(row.source_url, row, cal) : "";
  if (!row.source_url) g("source", {ok: false, detail: "no official release yet (source_url is empty)" + (row.reason ? ": " + row.reason : "")});
  else if (!host) g("source", {ok: false, detail: `${row.source_url} is not https on an official domain of ${row.maker} (launches.json official_domains)`});
  else { try { text = await fetchRelease(row.source_url, fetcher); g("source", {ok: text.length > 200, detail: text.length > 200 ? `fetched ${host}` : `${host} returned almost no text`}); } catch (e) { g("source", {ok: false, detail: `${host} could not be fetched (${String(e.message || e).slice(0, 60)})`}); } }
  if (!api && text) { const c = await client(env, {timeout: 150000}); api = c.api; if (!api) g("ai", {ok: false, detail: c.why}); }
  if (!text) g("ai", {ok: false, detail: "not called: no release to read"});
  else if (api) g("ai", {ok: true, detail: "Claude available"});
  if (api && text) {
    facts = await factSheet(api, {url: row.source_url, text, fetchedAt: now.toISOString()});
    // a model page often does not name the importer: launches.json keeps the importer by hand, so the draft and the review read the same name
    if (!facts.importer && row.importer) { facts.importer = String(row.importer).slice(0, 60); facts.importer_from = "launches.json"; }
    g("facts", facts.facts.length >= 3 ? {ok: true, detail: `${facts.facts.length} facts kept, ${facts.dropped} dropped (quote or number not in the release)`} : {ok: false, detail: facts.why ? "fact sheet: " + facts.why : `only ${facts.facts.length} facts kept from the release (${facts.dropped} dropped)`});
  } else g("facts", {ok: false, detail: "no fact sheet"});
  // the draft: two tries, the second told why the first was discarded
  let draft = null, why = "";
  if (api && facts && facts.facts.length >= 3) {
    for (let t = 0; t < 2 && !draft; t++) {
      const r = await ask(api, draftRequest(row, facts, slim, why));
      if (r.error) { why = r.error.why; break; }
      const a = answer(r.msg); if (!a.text) { why = a.why; if (/^refusal/.test(why)) break; continue; }
      let j = null; try { j = JSON.parse(a.text); } catch { why = "not JSON"; continue; }
      const bad = textCheck(j, facts, slim, data); if (bad) { why = bad; continue; }
      draft = j;
    }
    g("draft", draft ? {ok: true, detail: "Claude's draft passed the text checks"} : {ok: false, detail: "no usable draft: " + why});
  } else g("draft", {ok: false, detail: "not written: no fact sheet"});
  const published = now.toISOString().slice(0, 10); let pg = page(row, data, facts, draft, {published});
  // the second reading; when it finds problems, the writer gets them once and the revised draft is read again (the text checks hold for it too)
  let review = {ok: false, detail: "not run: no draft"};
  if (draft && api) {
    for (let round = 0; round < 2; round++) {
      const r = await ask(api, reviewRequest(facts, slim, pg.text));
      let rv = null; if (!r.error) { const a = answer(r.msg); try { rv = a.text ? JSON.parse(a.text) : null; } catch {} }
      if (!rv || !Array.isArray(rv.issues) || rv.issues.some(x => !x || typeof x.text !== "string")) { review = {ok: false, detail: "the second reading gave no answer" + (r.error ? ` (${r.error.why})` : "")}; break; }
      const hard = blocking(rv.issues), after = round ? " after one revision" : "";
      if (!rv.issues.length) { review = {ok: true, detail: "the second reading found no issue" + after}; break; }
      review = hard.length ? {ok: false, detail: `the second reading${round ? ", after one revision" : ""}: ` + hard.map(issueText).join(" | ").slice(0, 900), issues: rv.issues}
        : {ok: true, detail: `the second reading found no fact, tone or language problem${after}; style notes: ` + rv.issues.map(x => x.text).join(" | ").slice(0, 600), issues: rv.issues};
      if (round) break;
      const w = await ask(api, draftRequest(row, facts, slim, rv.issues.map(x => "- " + x.text).join("\n"), draft)); if (w.error) break;
      const a = answer(w.msg); let j = null; try { j = a.text ? JSON.parse(a.text) : null; } catch {}
      if (!j || textCheck(j, facts, slim, data)) break;
      draft = j; pg = page(row, data, facts, draft, {published});
    }
  }
  // the final text checks run on the whole page text, the closing line included
  const ft = pg.text.split("\n");
  const nb = numbersCheck(ft, facts || {facts: []}, slim, draft ? proseOf(draft) : [], data), wd = wordsCheck(pg.text);
  g("numbers", nb ? {ok: false, detail: nb} : {ok: true, detail: "every number is in the fact sheet or our data"});
  g("words", wd ? {ok: false, detail: wd} : {ok: true, detail: "no forbidden or judgmental wording"});
  g("review", review);
  g("seo", seoGate(pg.html, slug));
  g("images", imagesGate(pg.html, ledger));
  const ok = gates.every(x => x.ok), failed = gates.filter(x => !x.ok);
  const reason = failed.map(x => `${x.gate}: ${x.detail}`).join("; ");
  const sheet = facts ? {url: facts.url, fetched_at: facts.fetched_at, sha256: facts.sha256, importer: facts.importer, release_date: facts.release_date, facts: facts.facts} : null;
  // the data is the latest we have: when the month before this one is not in market.json yet, the report says so (the page shows its date)
  const prevYm = (d => d.getUTCFullYear() * 100 + d.getUTCMonth() + 1)(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)));
  const dataNote = data.as_of.year * 100 + data.as_of.month < prevYm ? `the data part uses the latest month in market.json, ${data.as_of.label}; ${MONTHS[prevYm % 100 - 1]} ${Math.floor(prevYm / 100)} is not out yet (the page says "נכון ל${data.as_of.label}")` : "";
  const report = {slug, at: now.toISOString(), dry, result: ok ? "publish" : "held", reason, data_as_of: data.as_of, data_note: dataNote, gates};
  fs.mkdirSync("out", {recursive: true});
  fs.writeFileSync(`out/launch-${slug}.html`, pg.html);
  fs.writeFileSync(`out/launch-${slug}-gates.json`, JSON.stringify(report, null, 1) + "\n");
  if (sheet) fs.writeFileSync(`out/launch-${slug}-facts.json`, JSON.stringify(sheet, null, 1) + "\n");
  fs.writeFileSync(`out/launch-${slug}-gates.md`, [`# Launch piece ${slug}: ${report.result}${dry ? " (dry run)" : ""}`, "", `Run: ${report.at}. Data: ${data.as_of.label} (market.json ${data.as_of.market_updated}, model/stats.json ${data.as_of.stats_updated}).`,
    ...(dataNote ? ["", "Note: " + dataNote + "."] : []), "", "| gate | result | detail |", "|---|---|---|", ...gates.map(x => `| ${x.gate} | ${x.ok ? "pass" : "FAIL"} | ${String(x.detail).replace(/\|/g, "/")} |`),
    ...(sheet ? ["", `Fact sheet: ${sheet.url}, fetched ${sheet.fetched_at}, ${sheet.facts.length} facts.`] : ["", "No fact sheet: " + (row.source_url ? "the release could not be read." : "source_url is empty.")]), ""].join("\n"));
  if (dry) return {report, page: pg};
  // a real run: publish, or hold with the reason (the workflow keeps the draft on a branch and tells Dudu)
  if (ok) {
    fs.mkdirSync(`magazine/${slug}`, {recursive: true});
    fs.mkdirSync(".github/launch-facts", {recursive: true}); fs.writeFileSync(`.github/launch-facts/${slug}.json`, JSON.stringify(sheet, null, 1) + "\n");
    const entry = {slug, title: pg.title, tag: "השקה", section: "launch", date: published, published: now.toISOString(), planned: row.planned || null, unplanned: !!row.unplanned,
      month: data.as_of.label, lead: pg.dek, dek: pg.dek, models: [...new Set([...((pg.html.match(/<!--mag:body-->([\s\S]*?)<!--\/mag:body-->/) || [])[1] || "").matchAll(/\/model\/([a-z0-9-]+)\//g)].map(x => x[1]))].sort()};   // the article's own links, not the site header's
    let og = null, oi = null; try { oi = await import("./og-image.mjs"); og = await oi.forPost(entry, pg.html); } catch (e) { console.error("og image skipped:", e.message); } finally { if (oi) await oi.close(); }
    if (og) Object.assign(entry, og);
    fs.writeFileSync(`magazine/${slug}/index.html`, page({...row, og: entry.img_1200x630 || null}, data, facts, draft, {published}).html);
    const ps = posts.filter(p => p.slug !== slug).concat(entry).sort(byNewest);
    fs.writeFileSync("magazine/posts.json", JSON.stringify(ps, null, 1));
    rebuildAll({sitemap: [[`${SITE}magazine/${slug}/`, published]]});
    Object.assign(row, {status: "published", reason: "", published: now.toISOString(), updated: now.toISOString()});
  } else Object.assign(row, {status: "held", reason: reason.slice(0, 500), updated: now.toISOString()});
  save(cal);
  return {report, page: pg};
}

async function main(argv) {
  const slug = argv.find(a => !a.startsWith("--"));
  if (!slug) { console.error("usage: launch-piece.mjs <slug> [--dry] [--data]"); return 2; }
  if (argv.includes("--data")) {
    const row = load().launches.find(r => r.slug === slug); if (!row) { console.error("no launch row " + slug); return 2; }
    console.log(JSON.stringify(dataPart(row, {M: JSON.parse(fs.readFileSync("market.json", "utf8")), S: JSON.parse(fs.readFileSync("model/stats.json", "utf8")), slugs: JSON.parse(fs.readFileSync("model/slugs.json", "utf8")), ...await naming()}), null, 1));
    return 0;
  }
  const {report, page: pg} = await build(slug, {dry: argv.includes("--dry")});
  for (const x of report.gates) console.log(`${x.ok ? "pass" : "FAIL"}  ${x.gate.padEnd(11)} ${x.detail}`);
  console.log(`${slug}: ${report.result}${report.dry ? " (dry run: out/launch-" + slug + ".html and out/launch-" + slug + "-gates.json, no site file)" : ""}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `result=${report.result}\ntitle=${pg.title.replace(/\n/g, " ")}\nreason=${report.reason.replace(/\n/g, " ").slice(0, 400)}\nimage_only=${imageOnly(report.gates) ? 1 : ""}\n`);
  return 0;
}

if (process.argv[1] && process.argv[1].endsWith("launch-piece.mjs") && process.argv.includes("--selftest")) {
  let bad = 0; const ok = (c, m) => { console.log((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
  const M = {updated: "2026-11-05", months: {"202501": 100, "202502": 100, "202601": 200, "202602": 300}, makers: {"מזדה": {"202501": 10, "202502": 10, "202601": 4, "202602": 6}},
    bodies: {"פנאי-שטח": {"202601": 150, "202602": 210}}, models: {"אקספנג|G6": {"202601": 40, "202602": 60}, "מזדה|CX-5": {"202601": 3, "202602": 5}}};
  const S = {updated: "2026-11-06", models: [{slug: "g6-1547", label: "XPeng", disp: "G6", act: 12894, rcPer: 0}]}, slugs = {"אקספנג|G6": "g6-1547"};
  const row = {slug: "mazda-cx-6e", maker: "מזדה", maker_display: "מאזדה", model: "CX-6e", importer: "דלק מוטורס", competitors: ["אקספנג|G6", "טסלה|NONE"], segment: {body: "פנאי-שטח"}, source_url: "https://www.mazda.co.il/r"};
  const d = dataPart(row, {M, S, slugs, brandLabel: x => x === "אקספנג" ? "XPeng" : x});
  ok(d.competitors.length === 1 && d.competitors[0].ytd === 100 && d.competitors[0].peak === 60 && d.competitors[0].active === 12894 && d.competitors[0].name === "XPeng G6", "data part: the competitor's deliveries, peak and active cars; an unknown key is left out");
  ok(d.maker.by_year.map(x => x.share_percent).join() === "10,2" && d.maker.top_model.share_of_maker_percent === 80 && d.body.share_percent === 72 && d.as_of.label === "פברואר 2026", "data part: the maker's share in the same months of each year, its top model, the body share");
  { const {modelNames} = await import("./market-intel.mjs"), {brandLabel, makeOf} = await import("./brands.mjs"), byAny = {idOf: modelNames().idOf, makerId: k => brandLabel(makeOf(k))};
    const x = dataPart({...row, maker: "מרצדס בנץ", maker_display: "", competitors: ["קיה|SPORTAGE HEV"], market_key: "טויוטה|YARIS CROSS HSD"}, {M: {...M, makers: {"מרצדס": M.makers["מזדה"]}, models: {"קיה|SPORTAGE": {"202602": 7}, "טויוטה|YARIS CROSS": {"202602": 9}}}, S, slugs, brandLabel, ...byAny});
    ok(x.competitors.length === 1 && x.competitors[0].name === "קיה Sportage" && x.competitors[0].ytd === 7 && x.maker.name === brandLabel("מרצדס") && x.maker.by_year[1].deliveries === 10 && x.model_itself.name === "טויוטה Yaris Cross" && x.model_itself.ytd === 9, "data part: a model and a maker are found by any of their names"); }
  ok(officialHost("https://www.mazda.co.il/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}) === "www.mazda.co.il" && !officialHost("https://news.example/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}) && !officialHost("http://www.mazda.co.il/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}),
    "source: https on an official domain only");
  const facts = {importer: "דלק מוטורס", release_date: "2026-11-18", facts: [{label: "מחיר", value: "179,900 ₪"}, {label: "טווח", value: "עד 484 ק\"מ"}, {label: "אחריות לסוללה", value: "8 שנים"}]};
  ok(numbersCheck(["המחיר לפי היבואן 179,900 ₪, ו-100 רכבי XPeng G6 נמסרו"], facts, d) === "" && /unknown number 180,000/.test(numbersCheck(["המחיר 180,000 ₪"], facts, d)), "numbers: from the fact sheet or the data only");
  ok(/count 100 next to מאזדה|count/.test(numbersCheck(["מאזדה CX-5 עם 100 מסירות, ו-XPeng G6 עם 60"], facts, {...d, competitors: [...d.competitors, {name: "מאזדה CX-5", ytd: 8, peak: 5}]})), "numbers: a competitor's count by another name is caught");
  ok(wordsCheck("ייתכן שהמחיר ישתנה") === "" && wordsCheck("הקונים זכאים להנחה") === "forbidden wording זכאי" && wordsCheck("מחיר מאכזב") === "forbidden wording מאכזב", "words: ייתכן passes, זכאי and judgmental words do not");
  const sl = launchData(d);
  ok(sl.competitors[0].deliveries_in_period === 100 && sl.competitors[0].deliveries_latest_month === 60 && sl.competitors[0].rank_latest_month_among_all_models === "הנמסר ביותר" && sl.maker.same_months_earlier.deliveries === 20 && !JSON.stringify(sl).includes("monthly") && !JSON.stringify(sl).includes("recalls_open"),
    "the writer's data: one figure set per competitor and the maker, no monthly rows and no recall rates");
  ok(pretty("MODEL Y") === "Model Y" && pretty("CX-5") === "CX-5" && pretty("RAV 4") === "RAV 4" && pretty("SPORTAGE HEV") === "Sportage HEV", "model names as the press writes them");
  const good = {title: "מאזדה CX-6e בישראל: טווח מוצהר של עד 484 ק\"מ, מ-179,900 שקל", dek: "דלק מוטורס, יבואנית מאזדה, משווקת את הדגם החשמלי.", lead_p: "דלק מוטורס, יבואנית מאזדה, מציעה בישראל את מאזדה CX-6e. המחיר מתחיל ב-179,900 שקל.", cards: [0, 1], drive_h: "מנוע, טווח וטעינה",
    drive_p: "לפי היבואנית, הטווח המוצהר מגיע ל-484 ק\"מ.\n\nהטעינה נעשית בעמדה מהירה.", equip_p: "האחריות לסוללה היא לשמונה שנים.", segment_p: "הדגם מצטרף לפלח שבו נמסרו 100 רכבי XPeng G6 מתחילת השנה.", maker_p: "",
    tldr: ["דלק מוטורס משווקת את הדגם מ-179,900 שקל.", "הטווח המוצהר הוא עד 484 ק\"מ.", "בפלח הזה XPeng G6 הוא הדגם הנמסר ביותר."]};
  ok(textCheck({...good, dek: good.dek + " והOCTAVIA"}, facts, sl, d) === "no hyphen between a Hebrew letter and a Latin name: והOCTAVIA", "a glued letter is caught: " + textCheck({...good, dek: good.dek + " והOCTAVIA"}, facts, sl, d));
  ok(textCheck(good, facts, sl, d) === "" && textCheck({...good, title: "x".repeat(66)}, facts, sl, d) === "title over 65 characters" && textCheck({...good, tldr: ["א."]}, facts, sl, d) === "bad tldr" && textCheck({...good, cards: [7]}, facts, sl, d) === "bad cards"
    && /repeats/.test(textCheck({...good, tldr: [good.lead_p.split(". ")[1], good.tldr[1], good.tldr[2]]}, facts, sl, d)) && /stiff/.test(textCheck({...good, equip_p: "האחריות מהווה יתרון."}, facts, sl, d)), "textCheck: fields, lengths, cards, a repeated sentence and stiff wording");
  { const pg = page(row, d, facts, good, {published: "2026-12-02"});
    ok(!/<table/.test(pg.html.split("<!--mag:body-->")[1].split("<!--/mag:body-->")[0]) && pg.html.includes("<h2>לאן הוא נכנס</h2>") && pg.html.includes('model/g6-1547/">XPeng G6</a>') && pg.html.includes("<h2>מה נבדוק בהמשך</h2>") && (pg.html.match(/class="fact"/g) || []).length === 2
      && pg.text.includes("[גוף הכתבה]") && !pg.text.includes("ריקול"), "the page: the car first, one segment paragraph with linked rivals, two picked cards, no table and no recall rates"); }
  ok(capGate([{slug: "a", section: "launch", date: "2026-11-02"}, {slug: "b", section: "launch", date: "2026-11-09"}, {slug: "c", section: "launch", date: "2026-10-30"}, {slug: "2026-10", date: "2026-11-06"}], "x", new Date("2026-11-29T05:00Z")).ok
    && !capGate([{slug: "a", section: "launch", date: "2026-11-02"}, {slug: "b", section: "launch", date: "2026-11-09"}, {slug: "c", section: "launch", date: "2026-11-20"}], "x", new Date("2026-11-29T05:00Z")).ok, "cap: 3 launch pieces a month");
  ok(!imagesGate('<figure class="mimg"><img src="https://x/a.jpg" alt=""></figure>', {images: []}).ok && !imagesGate('<main><img src="https://x/a.jpg" alt=""></main>', {images: [{url: "https://x/a.jpg"}]}).ok
    && imagesGate('<main><figure class="mimg"><img src="https://x/a.jpg" alt=""><figcaption>c</figcaption></figure></main>', {images: [{url: "https://x/a.jpg"}]}).ok
    && !imagesGate("<p>no image</p>", {images: []}).ok, "images: only the ledger's, and no article without its own image");
  { const noImg = imagesGate("<main><p>x</p></main>", {images: []}), seoImg = {gate: "seo", ok: false, detail: "seo-check: ERROR magazine/x/index.html: magazine article without its own image (every article goes up with one)"};
    ok(imageOnly([{gate: "words", ok: true}, {gate: "images", ...noImg}, seoImg]) && !imageOnly([{gate: "words", ok: false, detail: "x"}, {gate: "images", ...noImg}])
      && !imageOnly([{gate: "images", ...noImg}, {gate: "seo", ok: false, detail: "seo-check: ERROR a: without its own image; ERROR b: title missing"}]) && !imageOnly([{gate: "seo", ok: true}]), "held only for its image: the quiet notice, any other failure the usual one"); }
  ok(blocking([{kind: "style", text: "a"}]).length === 0 && blocking([{kind: "style", text: "a"}, {kind: "fact", text: "b"}, {kind: "tone", text: "c"}, {kind: "language", text: "d"}]).length === 3
    && REVIEW_SYSTEM.includes('"style"') && REVIEW_SYSTEM.includes('"fact"'), "the second reading: a style note does not hold the piece; fact, tone and language do");
  { const f = "out/.ap-test.json"; fs.mkdirSync("out", {recursive: true});
    fs.writeFileSync(f, JSON.stringify({modes: {SEO: "on"}})); const a = await killSwitch({AUTOPILOT_LOG: f});
    fs.writeFileSync(f, JSON.stringify({modes: {SEO: "observe"}})); const b = await killSwitch({AUTOPILOT_LOG: f});
    const c = await killSwitch({AUTOPILOT_LOG: "out/.nope.json"}); fs.unlinkSync(f);
    ok(a.ok && !b.ok && !c.ok, "kill switch: on passes, observe and an unreadable mirror hold"); }
  { const text = "דלק מוטורס מודיעה על השקת מאזדה CX-6e. המחיר: 179,900 ₪ כולל מע\"מ. טווח של עד 484 ק\"מ לפי WLTP. אחריות לסוללה ל-8 שנים.".repeat(1);
    const reply = o => ({stop_reason: "end_turn", content: [{type: "text", text: JSON.stringify(o)}], usage: {input_tokens: 1, output_tokens: 1}});
    const api = {messages: {create: async () => reply({importer: "דלק מוטורס", release_date: "2026-11-18", facts: [
      {label: "מחיר", value: "179,900 ₪", quote: "המחיר: 179,900 ₪ כולל מע\"מ"}, {label: "טווח", value: "עד 484 ק\"מ", quote: "טווח של עד 484 ק\"מ לפי WLTP"},
      {label: "סוללה", value: "78 קוט\"ש", quote: "סוללה של 78 קוט\"ש"}, {label: "אחריות", value: "9 שנים", quote: "אחריות לסוללה ל-8 שנים"}]})}};
    const fs1 = await factSheet(api, {url: "https://www.mazda.co.il/r", text, fetchedAt: "2026-11-29T05:00:00Z"});
    ok(fs1.facts.length === 2 && fs1.dropped === 2 && fs1.sha256.length === 64 && !JSON.stringify(fs1).includes("כולל מע"), "fact sheet: a quote not in the release, or a number not in its quote, is dropped; the release text is not kept"); }
  ok(DRAFT_SYSTEM.includes("ייתכן") && DRAFT_SYSTEM.includes("זכאי") && REVIEW_SYSTEM.includes("זכאי") && draftRequest(row, facts, d).model === MODEL && reviewRequest(facts, d, "x").output_config.format.schema === REVIEW_SCHEMA,
    "the prompts: ייתכן, never זכאי; the magazine's model; the review answers {ok, issues}");
  console.log(bad ? `${bad} failed` : "selftest ok"); process.exit(bad ? 1 : 0);
} else if (process.argv[1] && process.argv[1].endsWith("launch-piece.mjs")) process.exit(await main(process.argv.slice(2)));
