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
//   review        a second, separate Claude call reads the draft against the fact sheet and the data: {ok, issues[]}, ok only with no issue
//   seo           seo-check.mjs on the built page (--page)
//   images        every <img> of the page is in magazine/images-ledger.json (no ledger image: a data card, as now)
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
import {load, save, CAL} from "./launch-detect.mjs";
import {byNewest} from "./posts-order.mjs";

export const CAP = 3;
// beyond FORBIDDEN_WORDS: words that judge a maker, importer or dealer, hype, and "זכאי" (an entitlement only an authority grants: "ייתכן")
export const LAUNCH_WORDS = ["זכאי", "מאכזב", "אכזבה", "כישלון", "נכשל", "יקר מדי", "מופקע", "מטורף", "הפתעה", "מדהים", "חובה", "זינק", "קרס", "צנח", "שבר שיא", "הכי טוב", "הטוב ביותר", "מציאה", "עוקץ", "תרגיל"];
const MONTHS = ["ינואר", "פברואר", "מרץ", "אפריל", "מאי", "יוני", "יולי", "אוגוסט", "ספטמבר", "אוקטובר", "נובמבר", "דצמבר"];
const fmt = n => Math.round(n).toLocaleString("en-US");
const pct1 = x => Math.round(x * 10) / 10;
const norm = s => String(s || "").replace(/[\s\-]/g, "").toUpperCase();

// ---- the data part, from market.json and model/stats.json only
export function dataPart(r, {M, S, slugs, brandLabel = x => x}) {
  const keys = Object.keys(M.months).sort(), last = keys[keys.length - 1], Y = +last.slice(0, 4), L = +last.slice(4);
  const ym = (y, m) => `${y}${String(m).padStart(2, "0")}`, months = Array.from({length: L}, (_, i) => ym(Y, i + 1));
  const sumOf = (obj, y) => Array.from({length: L}, (_, i) => (obj || {})[ym(y, i + 1)] || 0).reduce((a, b) => a + b, 0);
  const slugOf = key => { const [mk, md] = key.split("|"); const e = Object.entries(slugs).find(([k]) => { const [a, b] = k.split("|"); return a === mk && norm(b) === norm(md); }); return e ? e[1] : null; };
  const statOf = sl => (S.models || []).find(m => m.slug === sl) || null;
  // a model's display name: the maker's display name and the model, without the maker twice ("MAZDA CX-5" of מזדה is "מאזדה CX-5")
  const nameOf = key => {
    const [mk0, md0] = key.split("|"), own = mk0 === r.maker, mk = own && r.maker_display ? r.maker_display : brandLabel(mk0);
    const en = own && r.maker_en ? r.maker_en.toUpperCase() : "", md = en && String(md0).toUpperCase().startsWith(en + " ") ? String(md0).slice(en.length + 1) : md0;
    return [/^[A-Za-z]/.test(mk) && String(md).toUpperCase().startsWith(mk.toUpperCase()) ? "" : mk, md].filter(Boolean).join(" ");
  };
  const competitors = (r.competitors || []).filter(k => M.models[k]).map(k => {
    const per = months.map(m => M.models[k][m] || 0), ytd = per.reduce((a, b) => a + b, 0), peakI = per.indexOf(Math.max(...per));
    const sl = slugOf(k), st = sl ? statOf(sl) : null;
    return {key: k, name: nameOf(k), slug: sl, monthly: per, ytd, peak: per[peakI], peak_month: MONTHS[peakI], months_with_deliveries: per.filter(x => x > 0).length,
      active: st ? st.act : null, recalls_open_per_1000: st ? st.rcPer : null};
  });
  const years = [...new Set(keys.map(k => +k.slice(0, 4)))].filter(y => y < Y && keys.includes(ym(y, L))).concat(Y);
  const mk = M.makers[r.maker] ? r.maker : null;
  const maker = mk ? {name: r.maker_display || brandLabel(mk), by_year: years.map(y => { const n = sumOf(M.makers[mk], y), t = sumOf(M.months, y); return {year: y, deliveries: n, share_percent: t ? pct1(n / t * 100) : 0}; })} : null;
  if (maker) {
    const own = Object.entries(M.models).filter(([k]) => k.split("|")[0] === mk).map(([k, v]) => ({key: k, name: nameOf(k), ytd: sumOf(v, Y)})).sort((a, b) => b.ytd - a.ytd);
    const tot = maker.by_year[maker.by_year.length - 1].deliveries;
    if (own[0] && tot) maker.top_model = {name: own[0].name, ytd: own[0].ytd, share_of_maker_percent: Math.round(own[0].ytd / tot * 100)};
  }
  const body = r.segment && r.segment.body && M.bodies[r.segment.body] ? (() => { const n = sumOf(M.bodies[r.segment.body], Y), t = sumOf(M.months, Y); return {type: r.segment.body, ytd: n, share_percent: t ? Math.round(n / t * 100) : 0}; })() : null;
  const own = r.market_key && M.models[r.market_key] ? {name: nameOf(r.market_key), ytd: sumOf(M.models[r.market_key], Y)} : null;
  return {as_of: {year: Y, month: L, label: `${MONTHS[L - 1]} ${Y}`, through: `מינואר עד ${MONTHS[L - 1]} ${Y}`, market_updated: M.updated, stats_updated: S.updated,
      definitions: {deliveries: "new private cars delivered in Israel (first registration in the Ministry of Transport registers); every share is of all those deliveries", by_year: `each year counts the same months, January to ${MONTHS[L - 1]}, so the years compare`, recalls_open_per_1000: "cars on the road with an open recall, per 1,000 active cars of the model"}},
    total_ytd: sumOf(M.months, Y), recalls_per: 1000, competitors, maker, body, model_itself: own};
}

// ---- the release: fetched now, only from an official domain; its text is read here and never stored
export function officialHost(url, r, cal) {
  let host; try { const u = new URL(url); if (u.protocol !== "https:") return ""; host = u.hostname.toLowerCase(); } catch { return ""; }
  const doms = [...((cal.official_domains || {})[r.maker] || []), ...(r.official_domains || [])];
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
For each fact give: label (2-4 Hebrew words, such as "מחיר", "טווח לפי WLTP", "אחריות לסוללה"), value (short, in Hebrew, with the numbers exactly as the release writes them and their units), and quote (the exact words of the release it comes from, copied character for character, at most 120 characters). A fact whose quote is not an exact copy is discarded by an automatic check, and so is a fact with a number that is not in its quote.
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
    out.facts.push({label: flat(f.label).slice(0, 40), value: flat(f.value).slice(0, 80)});
  }
  out.importer = flat(j.importer || "").slice(0, 60); out.release_date = /^\d{4}-\d{2}-\d{2}$/.test(j.release_date || "") ? j.release_date : "";
  return out;
}

// ---- Claude's launch text, from the fact sheet and the data
const DRAFT_SCHEMA = {type: "object", additionalProperties: false, required: ["title", "dek", "launch_p", "field_p", "tldr"], properties: {
  title: {type: "string"}, dek: {type: "string"}, launch_p: {type: "string"}, field_p: {type: "string"}, tldr: {type: "array", items: {type: "string"}}}};
export const DRAFT_SYSTEM = `You write the launch part of a "השקה בנתונים" article in the magazine of לוחית (luchit.app), an Israeli site that checks cars by licence plate and publishes data journalism on the Israeli car market. The page already shows fact cards from the release, and data sections built from the Ministry of Transport's open data (the competitors' monthly deliveries, active cars, open recalls, the maker's share of the market). You write only:
- title: at most 60 characters, starting with the maker and model as named in the facts ("מאזדה CX-6e בישראל: ..."), then the data angle in a few plain words. No question, no hype.
- dek: 1 or 2 sentences, at most 200 characters: what was launched and by whom, and what the data part shows.
- launch_p: 2 to 4 sentences on the launch itself, from the fact sheet only (who launched it, the price, the key specification), saying "לפי היבואן" or "לפי הודעת היבואן" for the importer's figures.
- field_p: 1 or 2 sentences that connect the launch to the data: name the competitors and the body type it joins. Give no delivery count: the data part right after it gives them in full, and a repeat reads badly.
- tldr: exactly 3 short sentences, worded differently from launch_p, each under 200 characters, for a reader in a hurry.
An automatic check discards the draft, without exceptions, when:
1. A number in digits is not in the fact sheet or the data exactly as given (thousands commas allowed). Never compute anything new: no differences, sums, ratios or roundings that are not given. Write ranks in words.
2. A delivery count does not stand right by its own model's name.
3. Any of these strings appears, even inside a longer word: ${[...FORBIDDEN_WORDS, ...LAUNCH_WORDS].join(", ")}.
Also: the importers, dealers and makers are the magazine's readers and partners: report, never judge them, their prices or their sales; no praise and no criticism. No causes and no forecasts, and no explanation of what a recall or a number means. Where a possibility has to be mentioned, use "ייתכן". Neutral forms (the plural) where people are mentioned; do not address the reader. Clear, correct Hebrew in a news register, past tense for what happened. No exclamation marks, no emoji, no English words other than names. Do not mention sources, websites or how the text was written.`;
export function draftRequest(row, facts, data, prev = "") {
  return {model: MODEL, max_tokens: 16000, thinking: {type: "adaptive"}, output_config: {effort: EFFORT, format: {type: "json_schema", schema: DRAFT_SCHEMA}}, system: DRAFT_SYSTEM,
    messages: [{role: "user", content: `The launch: ${row.maker_display || row.maker} ${row.model}${row.importer ? `, importer ${row.importer}` : ""}.\n<fact_sheet>\n${JSON.stringify({importer: facts.importer, release_date: facts.release_date, facts: facts.facts}, null, 1)}\n</fact_sheet>\n<data>\n${JSON.stringify(data, null, 1)}\n</data>` + (prev ? `\n\nYour previous draft was discarded by the automatic check: ${prev}. Write all the fields again and keep every rule.` : "")}]};
}
const REVIEW_SCHEMA = {type: "object", additionalProperties: false, required: ["ok", "issues"], properties: {ok: {type: "boolean"}, issues: {type: "array", items: {type: "string"}}}};
export const REVIEW_SYSTEM = `You are the fact checker and the tone editor of the magazine of לוחית (luchit.app). You get the fact sheet of an official car launch release, the magazine's own data, and the full text of an article about to be published on its own, with no other person reading it first. Read every sentence and report:
- a factual error: a claim, number or name that the fact sheet or the data does not support, or supports differently; a figure given to the wrong model; anything stated as fact that is not in either;
- tone: any wording that judges, praises or criticises the maker, the importer or dealers (they are the magazine's partners), hype, causes or forecasts, "זכאי" where "ייתכן" belongs, or addressing the reader;
- clumsy or wrong Hebrew that a reader would stumble on, and a sentence repeated almost word for word inside the body.
The article's parts are marked in [brackets]. The summary box and the fact cards restate the body's main facts by design: that is not a repetition. Each heading is on its own line. A zero in the data is the figure as given.
Answer as JSON: ok is true only when there is no issue at all; issues lists each problem in one short Hebrew sentence that quotes the words at fault. Be strict: when in doubt, report it.`;
export function reviewRequest(facts, data, text) {
  return {model: MODEL, max_tokens: 8000, thinking: {type: "adaptive"}, output_config: {effort: EFFORT, format: {type: "json_schema", schema: REVIEW_SCHEMA}}, system: REVIEW_SYSTEM,
    messages: [{role: "user", content: `<fact_sheet>\n${JSON.stringify({importer: facts.importer, release_date: facts.release_date, facts: facts.facts}, null, 1)}\n</fact_sheet>\n<data>\n${JSON.stringify(data, null, 1)}\n</data>\n<article>\n${text}\n</article>`}]};
}

// ---- the text checks (the numbers and words gates), shared by the draft loop and the final gates
export function textCheck(a, facts, data) {
  if (!a || typeof a !== "object") return "no draft";
  for (const f of ["title", "dek", "launch_p", "field_p"]) if (typeof a[f] !== "string" || !a[f].trim()) return "missing " + f;
  if (/\d/.test(a.field_p.replace(/\b[A-Z]+[\w-]*\d[\w-]*\b/g, ""))) return "field_p gives a number; the data part gives the deliveries";
  if (!Array.isArray(a.tldr) || a.tldr.length !== 3 || a.tldr.some(x => typeof x !== "string" || !x.trim() || x.length > 220)) return "bad tldr";
  if (a.title.length > 60) return "title over 60 characters";
  if (a.dek.length > 200) return "dek over 200 characters";
  return wordsCheck([a.title, a.dek, a.launch_p, a.field_p, ...a.tldr].join(" ")) || numbersCheck([a.title, a.dek, a.launch_p, a.field_p, ...a.tldr], facts, data);
}
const WORDS = new RegExp([...FORBIDDEN_WORDS, ...LAUNCH_WORDS].join("|"));
export const wordsCheck = t => { const m = String(t).match(WORDS); return m ? "forbidden wording " + m[0] : ""; };
// texts: every number must be known; prose (Claude's fields, default texts): each delivery count also stands by its own name (the data
// part's tables put counts of several models side by side, so they are not read for that)
export function numbersCheck(texts, facts, data, prose = texts) {
  const allowed = allowedNumbers(facts && facts.facts, facts && facts.release_date, data);
  for (const t of texts) { const u = unknownNumber(t, allowed); if (u) return "unknown number " + u; }
  // the delivery counts stand by their own names: misplaced() of the monthly article, with the competitors as its "models"
  const mp = {top_models: (data.competitors || []).flatMap(c => [{model: c.name, deliveries: c.ytd}, {model: c.name, deliveries: c.peak}]), top_makers: data.maker ? [{maker: data.maker.name, deliveries: data.maker.by_year[data.maker.by_year.length - 1].deliveries}] : [], top_body_types: []};
  for (const t of prose) { const w = misplaced(mp, t); if (w) return "count " + w; }
  return "";
}

// ---- the page
const prPlain = t => esc(t).replace(/(?<![\d.])1%/g, "אחוז אחד").replace(/(\d+(?:\.\d+)?)%/g, "$1 אחוזים");
const pctHe = n => +n === 1 ? "אחוז אחד" : `${n} אחוזים`;
export function dataHtml(row, d) {
  const name = `${row.maker_display || row.maker} ${row.model}`, c = d.competitors, th = d.as_of.through;
  const link = x => x.slug ? `<a href="${SITE}model/${x.slug}/">${esc(x.name)}</a>` : esc(x.name);
  let h = "";
  if (c.length) {
    h += `<h2>המגרש: ${c.map(x => esc(x.name)).join(" ו")}</h2>`;
    h += `<p>${c.map(x => `${th} נמסרו ${fmt(x.ytd)} רכבי ${link(x)}, ${x.months_with_deliveries === d.as_of.month ? `בכל אחד מ-${d.as_of.month} החודשים` : `ב-${x.months_with_deliveries} מתוך ${d.as_of.month} החודשים`}. החודש עם הכי הרבה מסירות היה ${x.peak_month}, עם ${fmt(x.peak)}.`).join(" ")}</p>`;
    h += `<div class="dtw"><table class="dt"><thead><tr><th>חודש</th>${c.map(x => `<th>${esc(x.name)}</th>`).join("")}</tr></thead><tbody>${c[0].monthly.map((_, i) => `<tr><td>${MONTHS[i]}</td>${c.map(x => `<td>${fmt(x.monthly[i])}</td>`).join("")}</tr>`).join("")}<tr><td><b>סך הכול</b></td>${c.map(x => `<td><b>${fmt(x.ytd)}</b></td>`).join("")}</tr></tbody></table></div>`;
    const st = c.filter(x => x.active != null);
    if (st.length) {
      h += `<h2>על הכביש ובריקולים</h2><p>${st.map(x => `לפי מאגרי משרד התחבורה, ${fmt(x.active)} רכבי ${esc(x.name)} פעילים על הכביש${x.recalls_open_per_1000 ? `, ו-${String(x.recalls_open_per_1000)} מכל 1,000 מהם עם ריקול פתוח` : `, ו-0 מכל 1,000 מהם עם ריקול פתוח`}.`).join(" ")}</p>`;
      h += `<div class="dtw"><table class="dt"><thead><tr><th>דגם</th><th>רכבים פעילים</th><th>ריקול פתוח לכל 1,000</th></tr></thead><tbody>${st.map(x => `<tr><td>${link(x)}</td><td>${fmt(x.active)}</td><td>${x.recalls_open_per_1000}</td></tr>`).join("")}</tbody></table></div>`;
    }
  }
  if (d.maker) {
    const by = d.maker.by_year, now = by[by.length - 1];
    h += `<h2>${esc(d.maker.name)} בשוק</h2><p>${th} נמסרו ${fmt(now.deliveries)} רכבים חדשים של ${esc(d.maker.name)}, ${prPlain(now.share_percent + "%")} מהמסירות.${d.maker.top_model ? ` ${prPlain(d.maker.top_model.share_of_maker_percent + "%")} מהם היו ${esc(d.maker.top_model.name)}.` : ""} כדי להשוות שנה לשנה, הטבלה מראה את אותם חודשים בכל שנה.</p>`;
    h += `<div class="dtw"><table class="dt"><thead><tr><th>שנה (ינואר עד ${MONTHS[d.as_of.month - 1]})</th><th>מסירות של ${esc(d.maker.name)}</th><th>חלק מהשוק</th></tr></thead><tbody>${by.map(x => `<tr><td>${x.year}</td><td>${fmt(x.deliveries)}</td><td>${pctHe(x.share_percent)}</td></tr>`).join("")}</tbody></table></div>`;
  }
  if (d.body) h += `<p>${th} רכבי ${esc(d.body.type)} היו ${prPlain(d.body.share_percent + "%")} מכל המסירות של רכבים פרטיים חדשים.</p>`;
  h += `<h2>מה נבדוק בהמשך</h2><p>כשהמסירות הראשונות של ${esc(name)} יופיעו במאגרי משרד התחבורה, נבדוק כמה נמסרו בשלושת החודשים הראשונים, ואיך זה נראה מול ${c.length ? c.map(x => esc(x.name)).join(" ו") : "המתחרים"} באותם חודשים.</p>`;
  return h;
}
// the plain text of the data part, for the review pass and the numbers gate
// block tags end a line (a heading never runs into its paragraph); inline tags vanish (no space before a comma after a link)
export const plainOf = html => String(html).replace(/<\/?(?:h[1-6]|p|li|tr|div|table|thead|tbody|br)\b[^>]*>/gi, "\n").replace(/<\/t[dh]>/gi, " | ").replace(/<[^>]+>/g, "").replace(/&quot;/g, '"').replace(/&amp;/g, "&").replace(/[ \t]+/g, " ").replace(/ *\n[\s|]*/g, "\n").trim();

export function page(row, d, facts, draft, {published, updated} = {}) {
  const name = `${row.maker_display || row.maker} ${row.model}`;
  const a = draft || {title: `${name} בישראל: המגרש בנתונים`, dek: `${name} בישראל: המתחרים, המסירות שלהם והמותג בשוק, לפי מאגרי משרד התחבורה.`, launch_p: "", field_p: "",
    tldr: [d.competitors[0] ? `${d.as_of.through} נמסרו ${fmt(d.competitors[0].ytd)} רכבי ${d.competitors[0].name}.` : `הנתונים נכונים ל${d.as_of.label}.`,
      d.maker ? `${d.as_of.through} ${d.maker.name} החזיקה ${d.maker.by_year[d.maker.by_year.length - 1].share_percent}% מהמסירות.` : "", "פרטי ההשקה יתווספו מההודעה הרשמית של היבואן."].filter(Boolean)};
  const cards = facts && facts.facts.length ? `<div class="facts">${facts.facts.slice(0, 6).map(f => `<div class="fact"><small>${esc(f.label)}</small><strong>${esc(f.value)}</strong></div>`).join("")}</div><p class="fnote">לפי ${esc(facts.importer || row.importer || "היבואן")}.</p>` : "";
  const hero = d.competitors[0] ? `<div class="hero"><small>${esc(d.competitors[0].name)}: מסירות ${esc(d.as_of.through)}</small><strong>${fmt(d.competitors[0].ytd)}</strong><em>נתוני משרד התחבורה, נכון ל${esc(d.as_of.label)}</em></div>` : "";
  const body = `\n${cards}${a.launch_p ? `<p>${prPlain(a.launch_p)}</p>` : ""}${a.field_p ? `<p>${prPlain(a.field_p)}</p>` : ""}\n${dataHtml(row, d)}\n`;
  const importer = facts && (facts.importer || row.importer) || row.importer || "היבואן";
  const src = row.source_url ? `${row.source_kind === "model_page" ? "עמוד הדגם באתר" : "הודעת"} ${esc(importer)}, <a href="${esc(row.source_url)}" rel="nofollow noopener">${esc(new URL(row.source_url).hostname.replace(/^www\./, ""))}</a>${facts && facts.release_date ? ` (${facts.release_date.split("-").reverse().join(".")})` : ""}. נתוני המסירות, הרכבים הפעילים והריקולים: מאגרי משרד התחבורה ב-data.gov.il, נכון ל<bdi>${esc(d.as_of.label)}</bdi>.`
    : `מאגרי משרד התחבורה ב-data.gov.il, נכון ל<bdi>${esc(d.as_of.label)}</bdi>.`;
  const html = article({slug: row.slug, section: "launch", title: a.title, desc: a.dek, published, updated, og: row.og || null, hero, tldr: a.tldr.map(prPlain), body, source: src});
  return {html, title: a.title, dek: a.dek, text: [`[כותרת] ${a.title}`, `[כותרת משנה] ${a.dek}`, "[תיבת סיכום \"בקצרה\"]", ...a.tldr, ...(facts ? ["[כרטיסי עובדות]", ...facts.facts.map(f => `${f.label}: ${f.value}`)] : []), "[גוף הכתבה]", a.launch_p, a.field_p, plainOf(dataHtml(row, d))].filter(Boolean).join("\n")};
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
  return bad.length ? {ok: false, detail: "images not in magazine/images-ledger.json: " + bad.join(", ").slice(0, 200)} : {ok: true, detail: "no image outside the ledger (data card)"};
}
export function seoGate(html, slug) {
  fs.mkdirSync("out", {recursive: true}); const f = `out/.seo-${slug}.html`; fs.writeFileSync(f, html);
  try { execFileSync("node", [".github/scripts/seo-check.mjs", "--page", f, "--as", `magazine/${slug}/index.html`], {stdio: "pipe"}); return {ok: true, detail: "seo-check: 0 errors on the page"}; }
  catch (e) { const out = String(e.stdout || "").split("\n").filter(l => l.startsWith("ERROR")).slice(0, 5).join("; "); return {ok: false, detail: "seo-check: " + (out || "failed").slice(0, 300)}; }
  finally { try { fs.unlinkSync(f); } catch {} }
}

// ---- one run
export async function build(slug, {dry = false, env = process.env, api = null, fetcher = fetch, now = new Date()} = {}) {
  const cal = load(), row = cal.launches.find(r => r.slug === slug);
  if (!row) throw new Error("no launch row " + slug);
  const {brandLabel} = await import("./brands.mjs");
  const M = JSON.parse(fs.readFileSync("market.json", "utf8")), S = JSON.parse(fs.readFileSync("model/stats.json", "utf8")), slugs = JSON.parse(fs.readFileSync("model/slugs.json", "utf8"));
  const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8")), ledger = JSON.parse(fs.readFileSync("magazine/images-ledger.json", "utf8"));
  const data = dataPart(row, {M, S, slugs, brandLabel});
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
      const r = await ask(api, draftRequest(row, facts, data, why));
      if (r.error) { why = r.error.why; break; }
      const a = answer(r.msg); if (!a.text) { why = a.why; if (/^refusal/.test(why)) break; continue; }
      let j = null; try { j = JSON.parse(a.text); } catch { why = "not JSON"; continue; }
      const bad = textCheck(j, facts, data); if (bad) { why = bad; continue; }
      draft = j;
    }
    g("draft", draft ? {ok: true, detail: "Claude's draft passed the text checks"} : {ok: false, detail: "no usable draft: " + why});
  } else g("draft", {ok: false, detail: "not written: no fact sheet"});
  const published = now.toISOString().slice(0, 10), pg = page(row, data, facts, draft, {published});
  // the final text checks run on the whole page text, the data part included
  const ft = pg.text.split("\n");
  const nb = numbersCheck(ft, facts || {facts: []}, data, draft ? [draft.title, draft.dek, draft.launch_p, draft.field_p, ...draft.tldr] : []), wd = wordsCheck(pg.text);
  g("numbers", nb ? {ok: false, detail: nb} : {ok: true, detail: "every number is in the fact sheet or our data"});
  g("words", wd ? {ok: false, detail: wd} : {ok: true, detail: "no forbidden or judgmental wording"});
  if (draft && api) {
    const r = await ask(api, reviewRequest(facts, data, pg.text));
    let rv = null; if (!r.error) { const a = answer(r.msg); try { rv = a.text ? JSON.parse(a.text) : null; } catch {} }
    g("review", rv && typeof rv.ok === "boolean" && Array.isArray(rv.issues) ? (rv.ok && !rv.issues.length ? {ok: true, detail: "the second reading found no issue"} : {ok: false, detail: "the second reading: " + (rv.issues.join(" | ") || "not ok").slice(0, 600), issues: rv.issues})
      : {ok: false, detail: "the second reading gave no answer" + (r.error ? ` (${r.error.why})` : "")});
  } else g("review", {ok: false, detail: "not run: no draft"});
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
    const {brandLabel} = await import("./brands.mjs"), row = load().launches.find(r => r.slug === slug); if (!row) { console.error("no launch row " + slug); return 2; }
    console.log(JSON.stringify(dataPart(row, {M: JSON.parse(fs.readFileSync("market.json", "utf8")), S: JSON.parse(fs.readFileSync("model/stats.json", "utf8")), slugs: JSON.parse(fs.readFileSync("model/slugs.json", "utf8")), brandLabel}), null, 1));
    return 0;
  }
  const {report, page: pg} = await build(slug, {dry: argv.includes("--dry")});
  for (const x of report.gates) console.log(`${x.ok ? "pass" : "FAIL"}  ${x.gate.padEnd(11)} ${x.detail}`);
  console.log(`${slug}: ${report.result}${report.dry ? " (dry run: out/launch-" + slug + ".html and out/launch-" + slug + "-gates.json, no site file)" : ""}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `result=${report.result}\ntitle=${pg.title.replace(/\n/g, " ")}\nreason=${report.reason.replace(/\n/g, " ").slice(0, 400)}\n`);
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
  ok(officialHost("https://www.mazda.co.il/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}) === "www.mazda.co.il" && !officialHost("https://news.example/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}) && !officialHost("http://www.mazda.co.il/r", row, {official_domains: {"מזדה": ["mazda.co.il"]}}),
    "source: https on an official domain only");
  const facts = {importer: "דלק מוטורס", release_date: "2026-11-18", facts: [{label: "מחיר", value: "179,900 ₪"}, {label: "טווח", value: "עד 484 ק\"מ"}, {label: "אחריות לסוללה", value: "8 שנים"}]};
  ok(numbersCheck(["המחיר לפי היבואן 179,900 ₪, ו-100 רכבי XPeng G6 נמסרו"], facts, d) === "" && /unknown number 180,000/.test(numbersCheck(["המחיר 180,000 ₪"], facts, d)), "numbers: from the fact sheet or the data only");
  ok(/count 100 next to מאזדה|count/.test(numbersCheck(["מאזדה CX-5 עם 100 מסירות, ו-XPeng G6 עם 60"], facts, {...d, competitors: [...d.competitors, {name: "מאזדה CX-5", ytd: 8, peak: 5}]})), "numbers: a competitor's count by another name is caught");
  ok(wordsCheck("ייתכן שהמחיר ישתנה") === "" && wordsCheck("הקונים זכאים להנחה") === "forbidden wording זכאי" && wordsCheck("מחיר מאכזב") === "forbidden wording מאכזב", "words: ייתכן passes, זכאי and judgmental words do not");
  const good = {title: "מאזדה CX-6e בישראל: מול XPeng G6", dek: "דלק מוטורס השיקה את מאזדה CX-6e. בדקנו את המתחרים במאגרים.", launch_p: "לפי היבואן, המחיר 179,900 ₪.", field_p: "היא נכנסת למגרש של XPeng G6 ושל טסלה MODEL Y.", tldr: ["א.", "ב.", "ג."]};
  ok(textCheck(good, facts, d) === "" && textCheck({...good, title: "x".repeat(61)}, facts, d) === "title over 60 characters" && textCheck({...good, tldr: ["א."]}, facts, d) === "bad tldr", "textCheck: lengths and fields");
  ok(capGate([{slug: "a", section: "launch", date: "2026-11-02"}, {slug: "b", section: "launch", date: "2026-11-09"}, {slug: "c", section: "launch", date: "2026-10-30"}, {slug: "2026-10", date: "2026-11-06"}], "x", new Date("2026-11-29T05:00Z")).ok
    && !capGate([{slug: "a", section: "launch", date: "2026-11-02"}, {slug: "b", section: "launch", date: "2026-11-09"}, {slug: "c", section: "launch", date: "2026-11-20"}], "x", new Date("2026-11-29T05:00Z")).ok, "cap: 3 launch pieces a month");
  ok(!imagesGate('<img src="https://x/a.jpg" alt="">', {images: []}).ok && imagesGate('<img src="https://x/a.jpg" alt="">', {images: [{url: "https://x/a.jpg"}]}).ok && imagesGate("<p>no image</p>", {images: []}).ok, "images: only the ledger's");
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
