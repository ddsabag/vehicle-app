// Diff review (QA thread with product; Dudu 1.11.2026 21:16 UTC "מקבל, נלך על 2 החבילות", monthly API credit, package A): Claude Opus reads
// a change before it reaches people, for what the guardians and the lint cannot judge: right-to-left cuts, text that clips at a large font,
// a page line that says more than the data shows, a dealer made a villain, a real plate, an event or an app call left out of its list, a
// release bump that misses one of its three files, a rule changed in one reader and not in the others, and plain bugs.
//   a pull request to main that touches the app (index.html, sw.js, android/, worker/), since wave B of the ops review (22.12.2026; product):
//     the first time everything it adds to main, then only what was added after the commit read last. In place of the pushes to next, which
//     since 30.11 held only what main already had, so ten green runs in a row read nothing
//   release  a manual run on a branch that waits for "שחרר": everything the branch adds to main (merge-base..head)
// A long change is read in parts (24-25.12.2026: the release of the new look changes index.html by half a million characters, and one request held 320,000,
// so the page itself would have been listed as "not read"): every part is a request of its own, a long file is cut between its changes, never inside
// one. Pages one generator writes (210 model pages in that release) carry the same change, so the one that changed most is read and the rest are named.
// After the diff come the functions and the constants that its new lines use and the diff does not show (called), so a call is judged by what it does.
// Each point is tied to a line the change touched (a point on an untouched line is dropped and counted), and the review only suggests:
// it never fails a run and never blocks a release. Product's rules (1.11 21:17 UTC) are RULES below; QA's release-sync is rule 9.
// The report: branch diff-review-out, a folder per branch (latest.md and <sha7>.md), state.json (reviews this month, commits done). The
// repo is public and so is its code, so the report may quote code; tokens and dollars go only to usage/*.enc.json, encrypted with
// .github/seo-data.pub.pem (visual-review's format). The cap is a count of reviews a month (CAP), so the spend is bounded in public.
// The answer on a pull request is one line and the report (--result), which the workflow puts on its commit as a check: green with no point,
// neutral with one, or with a high one in an earlier review of it, never red. Router: code:<branch>[:<sha>] (summary) when a manual review has a high point, so product reads it (a pull
// request has its check); ai:diff (summary) when the API failed and the review was skipped, ai:key (day) when the key or the credit is why; a
// good review closes ai:diff and ai:key. No key, DIFF_REVIEW=off, the month's cap or nothing to read: it skips quietly. Only a crash of this
// script is red (Failure alert, summary).
// Node 20, node: builtins, git and ./claude.mjs (its SDK installed by the workflow). Commands:
//   node diff-review.mjs --base SHA --head SHA --branch NAME --kind push|release --out DIR [--main REF] [--run URL] [--pr NUMBER] [--result FILE]
//   (--main: what is read since the last review leaves out main's commits that were merged in; --pr: --base is where the pull request left main)
//   node diff-review.mjs selftest     offline: a made-up repository and a fake API
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import * as claude from "./claude.mjs";

export const V = 1;
export const MODEL = "claude-opus-5-5";
export const CAP = 80;              // requests a calendar month (about 40 pull requests with a push or two each, at $0.1-0.4 a request; the release of the new look takes about 20)
export const PART = 200000;         // the diff of one request (~65K tokens)
export const PARTS = 28;            // the most requests one review sends; what is left is listed as not read. With 20, nine small files of the release that waited on 25.12.2026 were not read
const AT_ONCE = 3;                  // requests under way together
export const FILE_MAX = 90000;      // a text or a stylesheet with a longer diff is listed as not read (code of the app, its Workers and the bots is read whole)
const CONTEXT = [25, 8, 3];         // unchanged lines around a change: fewer when the file's diff is long (code that is cut into pieces keeps 8)
export const NEAR = 3;              // a point may sit this many lines from a touched line
export const REF = { files: /\.(m?js|html|kt)$/, lines: 30, each: 2500, all: 40000 };   // the definitions sent beside the diff: of which files, the longest one, all of them
const PRICE = { [MODEL]: [4, 20] };   // $ per million tokens, for the encrypted usage file only (cache write 1.25x, read 0.05x)
const SKIP = [/^data\//, /\.(png|jpe?g|webp|gif|ico|svg|pdf|woff2?|ttf|otf|apk|aab|jar|zip|gz|mp4|webm|mp3)$/i, /(^|\/)package-lock\.json$/, /\.enc\.json$/, /\.min\.js$/,
  /^((magazine|model|analytics)\/)?[\w-]+\.json$/, /^sitemap[\w-]*\.xml$/];   // data files and the map of the site, written by bots and checked by them (models.json, market.json …)
const CODE = f => /^(index\.html|sw\.js|android\/|worker\/|\.github\/scripts\/)/.test(f);   // read whole, however long
// pages one generator writes: of more than PAGES_ALIKE changed in one family, the one that changed most is read
const FAMILY = /^(model|magazine|brand|check|guide)\/[^/]+\/index\.html$/, PAGES_ALIKE = 3;
// the order a reviewer reads in: the app first, then what serves it, the pages and mails people read, the bots, and the rest
const RANK = [/^index\.html$/, /^sw\.js$/, /^android\//, /^worker\//, /\.html$/, /^\.github\/store-listing\//, /^\.github\/scripts\//, /^\.github\/workflows\//, /./];

const IO = { env: process.env, out: s => process.stdout.write(s + "\n"), now: () => Date.now(), claude, router: () => import("./alert.mjs"),
  git: (args, cwd) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }),
  pub: () => fs.readFileSync(new URL("../seo-data.pub.pem", import.meta.url), "utf8"), cwd: process.cwd() };
const J = s => { try { return JSON.parse(s); } catch { return null; } };
const clip = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

export const RULES = [
  ["rtl", "Right to left: a one-line name that can hold English (a make or model, a dealer, an importer) goes through cutHtml(parts) on a .cut element; never a bare white-space:nowrap + text-overflow:ellipsis on mixed Hebrew/English text (in RTL it cuts the START of the English part: 'טויוטה LLA…'). Arrays or <bdi> where digits could follow an English part."],
  ["zoom", "Text zoom: the app's WebView follows the phone's font size (130% and 200% are tested). Nothing with a fixed height in px that clips text at a large font; no new text under 12px; no tap target under 40px."],
  ["data", "Data accuracy: a page line about recalls, owners, the yearly test, EV / heavy / two-wheeler, personal imports or cancelled cars says only what the data shows. A change to a line that .github/scripts/site-data-audit.mjs mirrors (its GROUPS) must change that guard too. A changed data rule must reach its other readers: catalog-build, models.mjs, pages.mjs, modelstats, new-models.mjs, market.mjs, ideas.mjs, worker/live, site-data-audit.mjs."],
  ["golden", "Golden rule of the wording: dealers and importers are customers, never villains. 'ייתכן' where the data is uncertain. Hebrew in neutral forms (no gendered address to the reader)."],
  ["plates", "No real licence plates anywhere (code, comments, fixtures, logs): only the example plates (7654321, the app's sample plate and the fixtures' own; never 12-345-67 or 1234567, which belong to real cars). A hash or base64 of a plate is the plate. No business numbers (users, installs, money) in anything public."],
  ["events", "Analytics: a new or renamed GA4 event or parameter must be in .github/scripts/ga4-admin.mjs (its selftest), and the measurement thread must be told."],
  ["bridge", "App bridge: a call to window.Android.* or a page function the Android app calls must stay in .github/scripts/app-wiring.mjs's list."],
  ["release", "A version bump changes three things together: APP_VERSION in index.html, SHELL 'luchit-shell-X.0' in sw.js, and android/release-notes.txt (first line '# X', Hebrew bullets starting with '• ', at most 500 characters)."],
  ["sync", "Release sync: a user-visible feature that is added, changed or removed is reflected where people read about it: the store listing lines (.github/store-listing/), the site, the FAQ and the magazine never promise what the app no longer does; a change in the data collected changes .github/store-listing/data-safety.csv and privacy.html."],
  ["bug", "A plain bug: wrong logic, a crash or an unhandled error, a broken selector or id, a race, a leak of state between screens, a missing await, an off-by-one, a regression of behaviour that existed before the change."],
];
const RULE_IDS = RULES.map(r => r[0]);
const SEVERITIES = ["high", "medium", "low"];

export const SYSTEM = `You review a code change to לוחית (luchit.app), an Israeli car-check app: a single-page Hebrew (right-to-left) web app in index.html that also ships inside an Android WebView app (android/), with a service worker (sw.js), Cloudflare Workers (worker/) and GitHub Actions bots (.github/). People type a licence plate and see the Ministry of Transport's open data about the car.

Facts about the page that a diff does not show: index.html has a global [hidden]{display:none!important}, so setting .hidden always hides an element whatever its display rule; one-line names go through cutHtml() on a .cut element on purpose. About the bots: queue: max under a workflow's concurrency is a real GitHub key (runs wait for their turn, none is dropped).

You get the change as a unified diff with context, and after it, for reference, the functions and constants its new lines use and the diff does not show. Read those before a point that rests on what they do, and make no point about them. Report only real problems the change brings, each tied to one line of the NEW version of a file in the diff (a line the change added or touched, or the line where something was removed). Judge by these rules:

${RULES.map((r, i) => `${i + 1}. [${r[0]}] ${r[1]}`).join("\n")}

Leave out: style, naming, formatting and refactoring opinions; anything already caught by the automatic checks (ui-lint, the UI and App guardians, app-wiring, the selftests); problems in lines the change did not touch; guesses about code you cannot see. If you are not fairly sure, say so with confidence "likely" instead of "sure", or leave it out. An empty list is the right answer for a clean change. Never invent a line number: use the new file's line numbers shown in the diff (the hunk headers give them).

severity: high = people would see something wrong or broken, data shown wrong, a real plate or business number exposed, or a release that would ship incomplete; medium = likely to hurt in some cases; low = worth a look.
what: the problem in one or two plain sentences (English). fix: the smallest change that fixes it, in one sentence.`;

const SCHEMA = { type: "object", additionalProperties: false, required: ["points", "note"], properties: {
  note: { type: "string", description: "one sentence on the change as a whole" },
  points: { type: "array", items: { type: "object", additionalProperties: false, required: ["file", "line", "rule", "severity", "confidence", "what", "fix"], properties: {
    file: { type: "string" }, line: { type: "integer" }, rule: { type: "string", enum: RULE_IDS }, severity: { type: "string", enum: SEVERITIES },
    confidence: { type: "string", enum: ["sure", "likely"] }, what: { type: "string" }, fix: { type: "string" } } } } } };

// ---- the diff: which files, in which order, and which new lines each touched
export function pick(names) {
  const read = [], skipped = [];
  for (const f of names) (SKIP.some(r => r.test(f)) ? skipped : read).push(f);
  const rank = f => RANK.findIndex(r => r.test(f));
  read.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  return { read, skipped };
}

// new-file line numbers the diff touched: every added line, and for a removal the line it was removed before
export function touched(diff) {
  const lines = new Set(); let n = 0;
  for (const l of diff.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = +h[1]; continue; }
    if (!n) continue;
    if (l.startsWith("+") && !l.startsWith("+++")) { lines.add(n); n++; }
    else if (l.startsWith("-") && !l.startsWith("---")) lines.add(Math.max(1, n));
    else if (!l.startsWith("\\")) n++;
  }
  return lines;
}
// what the new lines use and the diff does not show, as it is in the new version: functions by name, and constants in capitals. Without it a call was
// judged by its name (22.12.2026: a point whose answer was the first line of the function it was about)
const DEFS = [/(?:^|[\s;{}(,])function\s*\*?\s*([A-Za-z_$][\w$]*)\s*\(/g, /(?:^|[\s,;{(])([A-Za-z_$][\w$]*)\s*=\s*(?:async\s*)?(?:\([^()]*\)|[A-Za-z_$][\w$]*)\s*=>/g,
  /(?:^|\s)fun\s+([A-Za-z_]\w*)\s*\(/g, /(?:^|[\s;])(?:const|let|var|val)\s+([A-Z][A-Z0-9_]+)\s*=/g];
export function called(diff, text) {
  const lines = text.split("\n"), defs = new Map(), shown = new Set(), uses = new Map(), out = []; let n = 0;
  lines.forEach((l, i) => { for (const r of DEFS) for (const m of l.matchAll(r)) defs.set(m[1], [...(defs.get(m[1]) || []), i + 1]); });
  for (const l of diff.split("\n")) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)/.exec(l);
    if (h) { n = +h[1]; continue; }
    if (!n || l.startsWith("-") || l.startsWith("\\")) continue;
    shown.add(n);
    if (l.startsWith("+")) for (const m of l.slice(1).matchAll(/(?<![.\w$])(?:([A-Za-z_$][\w$]*)\s*\(|([A-Z][A-Z0-9_]+)\b)/g)) { const k = m[1] || m[2]; if (!uses.has(k)) uses.set(k, n); }
    n++;
  }
  for (const [name, at] of uses) {
    const all = defs.get(name), line = all && (all.filter(x => x <= at).at(-1) || all[0]);   // of two with one name, the nearest above
    if (!line || shown.has(line)) continue;
    let body = "", depth = 0;
    for (const l of lines.slice(line - 1, line - 1 + REF.lines)) {   // to where its brackets close
      body += (body ? "\n" : "") + l;
      for (const c of l) depth += "([{".includes(c) ? 1 : ")]}".includes(c) ? -1 : 0;
      if (depth <= 0 || body.length > REF.each) break;
    }
    out.push({ name, line, text: body.length > REF.each ? body.slice(0, REF.each) + " …" : body });
  }
  return out;
}
export const near = (set, line) => { for (let d = 0; d <= NEAR; d++) if (set.has(line - d) || set.has(line + d)) return true; return false; };

// a long diff cut between its changes (hunks), never inside one; every piece carries the file's header, so it reads as a diff of its own
export function cut(diff, most) {
  const at = diff.search(/^@@ /m); if (diff.length <= most || at < 0) return [diff];
  const head = diff.slice(0, at), out = [];
  for (const h of diff.slice(at).split(/^(?=@@ )/m)) { if (out.length && head.length + out.at(-1).length + h.length <= most) out[out.length - 1] += h; else out.push(h); }
  return out.map(x => head + x);
}

// from: what the diff starts from (a commit, or the tree of "before" with main merged in, see own()); base..head still names the commits.
// parts: one request each, { files: [{ file, diff, lines, piece }], refs, chars }; files: the names that are read, whole or in pieces
export function gather(base, head, cwd = IO.cwd, from = base) {
  const names = IO.git(["diff", "--name-only", "--no-renames", from, head], cwd).split("\n").filter(Boolean);
  const { read, skipped } = pick(names), parts = [], long = [], other = skipped.map(f => ({ file: f, why: "not code" }));
  const alike = new Map(); for (const f of read) { const k = FAMILY.exec(f)?.[1]; if (k) alike.set(k, [...(alike.get(k) || []), f]); }
  const leave = new Set();
  for (const [k, fs] of alike) if (fs.length > PAGES_ALIKE) {
    const size = new Map(IO.git(["diff", "--numstat", "--no-renames", from, head, "--", ...fs], cwd).split("\n").filter(Boolean).map(l => { const [a, d, f] = l.split("\t"); return [f, (+a || 0) + (+d || 0)]; }));
    const most = [...fs].sort((a, b) => (size.get(b) || 0) - (size.get(a) || 0) || a.localeCompare(b))[0];
    for (const f of fs) if (f !== most) leave.add(f);
    other.push({ file: `${k}/*/index.html, ${fs.length - 1} more`, why: `written by the generator that wrote ${most}, which stands for them` });
  }
  for (const f of read) {
    if (leave.has(f)) continue;
    const code = CODE(f), most = code ? PART : FILE_MAX;
    let d = "";
    for (const u of CONTEXT.slice(0, code ? 2 : 3)) { d = IO.git(["diff", "--no-color", "--no-renames", "-U" + u, from, head, "--", f], cwd); if (d.length <= most) break; }
    if (!d.trim()) continue;
    if (/^Binary files /m.test(d)) { other.push({ file: f, why: "binary" }); continue; }
    if (!code && d.length > most) { long.push({ file: f, why: "too big to read" }); continue; }
    const pieces = cut(d, PART);
    pieces.forEach((diff, i) => {
      const name = pieces.length > 1 ? `${f} (piece ${i + 1} of ${pieces.length})` : f;
      if (diff.length > 2 * PART) { long.push({ file: name, why: "too big to read" }); return; }   // one change of that length: a data dump inside code
      let p = parts.find(p => p.chars + diff.length <= PART);   // the first request with room for it
      if (!p) { if (parts.length >= PARTS) { long.push({ file: name, why: "over the size of one review" }); return; } parts.push(p = { files: [], refs: [], chars: 0 }); }
      p.files.push({ file: f, diff, lines: touched(diff), piece: pieces.length > 1 ? [i + 1, pieces.length] : null }); p.chars += diff.length;
    });
  }
  const text = new Map(), whole = f => { if (!text.has(f)) { let s = ""; try { s = IO.git(["show", `${head}:${f}`], cwd); } catch { /* a file the change removes */ } text.set(f, s); } return text.get(f); };
  for (const p of parts) { let room = REF.all;
    for (const x of p.files.filter(x => REF.files.test(x.file))) for (const r of called(x.diff, whole(x.file))) if (r.text.length <= room) { room -= r.text.length; p.refs.push({ file: x.file, ...r }); } }
  const log = IO.git(["log", "--no-merges", "--format=%h %s", "-n", "60", `${base}..${head}`], cwd).trim();
  return { parts, files: [...new Set(parts.flatMap(p => p.files.map(f => f.file)))], notRead: [...long, ...other], log };
}

export function request(g, o, i = 0) {
  const p = g.parts[i], many = g.parts.length > 1, elsewhere = many ? g.files.filter(f => !p.files.some(x => x.file === f)) : [], cutHere = p.files.filter(x => x.piece);
  const text = [`Branch: ${o.branch} (${o.kind === "release" ? "everything it adds to main, before release" : o.pr ? "what was added since the last review" : "one push"}). Commits:`, g.log || "(none listed)", "",
    ...(many ? [`The change is long, so it is read in ${g.parts.length} parts, and this is part ${i + 1}. The others are read on their own: make no point that something this part uses or promises is missing, only that what is here is wrong.${cutHere.length ? ` Only a part of its changes is here: ${cutHere.map(x => `${x.file} (piece ${x.piece[0]} of ${x.piece[1]})`).join(", ")}.` : ""}${elsewhere.length ? ` In the other parts: ${elsewhere.slice(0, 80).join(", ")}${elsewhere.length > 80 ? ", …" : ""}.` : ""}`, ""] : []),
    ...p.files.map(f => f.diff), "", ...(p.refs.length ? ["For reference, what the new lines use and the diff does not show, as it is now (not a part of the change):", "", ...p.refs.map(r => `=== ${r.file}:${r.line}\n${r.text}\n`)] : []), g.notRead.length ? `Not shown: ${g.notRead.map(x => x.file).join(", ")}` : ""].join("\n");
  return { model: MODEL, max_tokens: 16000, system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
    output_config: { effort: "medium", format: { type: "json_schema", schema: SCHEMA } }, messages: [{ role: "user", content: [{ type: "text", text }] }] };
}

// a push that merges main into the branch carries main's commits, which were reviewed or released already: only the branch's own commits
// are read. None of its own: nothing to read. Some: the diff starts from "before" with the main it took merged in (git merge-tree), so
// main's lines are not read again; a conflict there leaves the plain range.
export function own(base, head, main, cwd = IO.cwd) {
  const isMain = c => { try { IO.git(["merge-base", "--is-ancestor", c, main], cwd); return true; } catch { return false; } };
  const all = IO.git(["rev-list", "--no-merges", `${base}..${head}`], cwd).split("\n").filter(Boolean), mine = all.filter(c => !isMain(c));
  if (!mine.length) return { skip: all.length ? "only main's commits (a merge of main into the branch)" : "", from: base };
  if (mine.length === all.length) return { skip: "", from: base };
  try { const tip = IO.git(["merge-base", main, head], cwd).trim(), t = IO.git(["merge-tree", "--write-tree", base, tip], cwd).split("\n")[0].trim();
    return { skip: "", from: /^[0-9a-f]{40}$/.test(t) ? t : base, mine: mine.length, all: all.length }; } catch { return { skip: "", from: base }; }
}

// the answer's points that hold: a file in the diff, a line the change touched, a known rule
const order = (a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || ((a.confidence === "sure" ? 0 : 1) - (b.confidence === "sure" ? 0 : 1)) || a.file.localeCompare(b.file) || a.line - b.line;
export function check(reply, part) {
  const kept = [], dropped = [];
  for (const p of (reply && Array.isArray(reply.points) ? reply.points : [])) {
    const f = part.files.filter(x => x.file === p.file), why = !f.length ? "a file the diff does not show" : !Number.isInteger(p.line) || !f.some(x => near(x.lines, p.line)) ? "a line the change did not touch"
      : !RULE_IDS.includes(p.rule) || !SEVERITIES.includes(p.severity) ? "an unknown rule or severity" : "";
    (why ? dropped : kept).push(why ? { ...p, why } : p);
  }
  return { kept: kept.sort(order), dropped, note: clip(reply && reply.note, 300) };
}

function seal(obj) {
  const k = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", k, iv);
  const data = Buffer.concat([ci.update(JSON.stringify(obj)), ci.final()]);
  const ek = crypto.publicEncrypt({ key: IO.pub(), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k);
  return JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: data.toString("base64") });
}
const cost = u => { const [i, o] = PRICE[MODEL]; return (u.input * i + u.cacheWrite * i * 1.25 + u.cacheRead * i * 0.05 + u.output * o) / 1e6; };
const highs = ps => ps.filter(p => p.severity === "high").length;
// the pull request's check in one line: how many files were read, and how many did not fit in it, so a review that passed over the page never
// looks clean. earlier: its reviews before this one. Nobody here knows which of their points were fixed since, so a high one keeps the check
// neutral, "look before the release"
export function answer(points, { files = 0, unread = 0, since = "", earlier = [] } = {}) {
  const n = points.length, h = highs(points), was = since ? earlier.reduce((x, e) => x + e.n, 0) : 0, wasHigh = since ? earlier.reduce((x, e) => x + (e.high || 0), 0) : 0;
  return { conclusion: n || wasHigh || unread ? "neutral" : "success", title: (n ? `${n} point${n === 1 ? "" : "s"}${h ? `, ${h} high,` : ""}` : "no points")
    + ` in ${files} file${files === 1 ? "" : "s"}${since ? ` changed since ${since.slice(0, 7)}` : ""}` + (unread ? `, ${unread} not read` : "") + (was ? `; ${was} before it${wasHigh ? `, ${wasHigh} high` : ""}` : "") };
}
const folder = b => String(b).replace(/[^A-Za-z0-9._-]+/g, "-").slice(0, 60) || "branch";
const repoUrl = env => `https://github.com/${env.GITHUB_REPOSITORY || "ddsabag/vehicle-app"}`;

export function reportMd(r, env = IO.env) {
  const blob = (f, l) => `${repoUrl(env)}/blob/${r.head}/${f}#L${l}`, cell = s => clip(s, 400).replace(/\|/g, "/");
  const what = r.pr ? (r.since ? `pull request ${r.pr}, added since ${r.since.slice(0, 7)}` : `pull request ${r.pr}`) : r.kind === "release" ? "before release" : "push";
  return [`### Diff review: ${r.branch} ${r.head.slice(0, 7)} (${what}): ${r.points.length} points, ${highs(r.points)} high`, "",
    `Base ${r.base.slice(0, 7)} → ${r.head.slice(0, 7)}. ${r.files} files read${r.parts > 1 ? ` in ${r.parts} parts` : ""}${r.notRead.length ? `, ${r.notRead.length} not read` : ""}. ${r.run ? `[run](${r.run}). ` : ""}Suggestions only: nothing here blocks a release.`, "",
    ...[r.note].flat().filter(Boolean).map(n => `> ${n}\n`),
    ...(r.points.length ? ["| severity | rule | where | what | fix |", "|---|---|---|---|---|",
      ...r.points.map(p => `| ${p.severity}${p.confidence === "likely" ? " (likely)" : ""} | ${p.rule} | [${p.file}:${p.line}](${blob(p.file, p.line)}) | ${cell(p.what)} | ${cell(p.fix)} |`), ""] : ["No points.", ""]),
    ...(r.dropped.length ? [`Dropped (not tied to a line the change touched): ${r.dropped.length}.`, "", ...r.dropped.slice(0, 10).map(d => `- ${d.file}:${d.line} (${d.why}): ${clip(d.what, 160)}`), ""] : []),
    ...(r.earlier?.length ? ["Earlier on this pull request: " + r.earlier.map(e => `[${e.sha}](${repoUrl(env)}/blob/diff-review-out/${folder(r.branch)}/${e.sha}.md) ${e.n} point${e.n === 1 ? "" : "s"}${e.high ? `, ${e.high} high` : ""}`).join("; ") + ".", ""] : []),
    ...(r.notRead.length ? ["Not read: " + r.notRead.slice(0, 40).map(x => `\`${x.file}\` (${x.why})`).join(", ") + (r.notRead.length > 40 ? ", …" : ""), ""] : []),
  ].join("\n");
}

function summary(md) { try { if (IO.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(IO.env.GITHUB_STEP_SUMMARY, md + "\n"); } catch { /* the log has it */ } }

async function tell(kind, o, extra = {}) {
  let router = null, tg = null;
  try { router = await IO.router(); tg = await import("./tg-text.mjs"); } catch { return; }
  try {
    if (kind === "key") await router.alert("day", "ai:key", tg.msg({ kind: "today", area: "bots", title: "מפתח ה-Claude API לא עובד או שהקרדיט נגמר",
      text: `בדיקת הקוד של ${o.branch} לא רצה. סביר שגם שאר הבוטים שנעזרים ב-Claude ממשיכים בלעדיו.`,
      what: "להיכנס לקונסולה של Anthropic ולבדוק את המפתח ואת תקרת ההוצאה של luchit-bots. אם צריך, להדביק את המפתח מחדש בסוד ANTHROPIC_API_KEY." }), o.run || "", { today: "loud", legacy: () => false });
    else if (kind === "api") await router.alert("summary", "ai:diff", tg.msg({ kind: "info", area: "bots", title: "בדיקת הקוד לפני שחרור לא הצליחה לפנות ל-Claude",
      text: `השינוי ב-${o.branch} לא נבדק הפעם. אפשר להריץ אותה שוב ידנית.`, raw: extra.why }), o.run || "", { today: "silent", legacy: () => false });
    else if (kind === "points") await router.alert("summary", extra.key, tg.msg({ kind: "info", area: "app", title: "בדיקת הקוד מצאה נקודות לבדוק לפני שחרור",
      text: `בענף ${o.branch}: ${extra.high} נקודות חשובות מתוך ${extra.all}. הבדיקה רק מציעה ולא עוצרת שום דבר.`, what: "שרשור המוצר עובר על הדוח ומחליט." }), extra.link, { today: "silent", legacy: () => false });
    else await router.resolve(["ai:diff", "ai:key"]);
  } catch { /* the report on the branch still says it */ }
}

export async function run(o) {
  const env = IO.env, say = IO.out, note = t => say(`::notice title=Diff review (${o.branch})::${t}`);
  const result = (a, text) => { if (o.result) fs.writeFileSync(o.result, JSON.stringify({ ...a, summary: String(text).slice(0, 60000) })); };   // a check's text holds 65,535 characters
  const stop = (t, a) => { note("skipped: " + t); summary(`### Diff review (${o.branch})\n\nSkipped: ${t}.\n`); const { text = "", ...x } = a || { conclusion: "neutral", title: "not read: " + t }; result(x, `Skipped: ${t}.${text ? `\n\nThe last review here:\n\n${text}` : ""}`); return 0; };
  if (String(env.DIFF_REVIEW || "").toLowerCase() === "off") return stop("DIFF_REVIEW=off");
  if (!o.base || !o.head || !/^[0-9a-f]{7,40}$/i.test(o.head) || !/^[0-9a-f]{7,40}$/i.test(o.base)) return stop("no base and head commits");
  const statePath = path.join(o.out, "state.json"), now = new Date(IO.now()), month = now.toISOString().slice(0, 7);
  const st = J(fs.existsSync(statePath) ? fs.readFileSync(statePath, "utf8") : "") || {};
  if (st.month !== month) Object.assign(st, { month, reviews: 0 });
  st.done ||= {}; st.prs ||= {};
  // a pull request: everything it adds to main, and from its second review on only what came after the commit read last (a rewritten branch: everything again)
  const last = o.pr ? st.prs[o.pr] : null, clean = { conclusion: "success", title: "no code to read" };
  const after = c => { try { IO.git(["merge-base", "--is-ancestor", c, o.head], IO.cwd); return true; } catch { return false; } };
  const since = last && last.head !== o.head && after(last.head) ? last.head : "";
  if (o.pr) Object.assign(o, since ? { kind: "push", base: since } : { kind: "release" });
  // what the pull request had before stands, with its report, when this push has nothing of its own to read
  const stands = last && { conclusion: last.conclusion, title: last.title, text: (() => { try { return fs.readFileSync(path.join(o.out, folder(o.branch), `${last.head.slice(0, 7)}.md`), "utf8"); } catch { return ""; } })() };
  if (st.done[o.head]) return stop(`${o.head.slice(0, 7)} was reviewed already`, stands);
  if (st.reviews >= CAP) return stop(`this month's ${CAP} requests are used`);
  if (!env.ANTHROPIC_API_KEY) return stop("no ANTHROPIC_API_KEY");
  const mine = o.kind === "push" && o.main ? own(o.base, o.head, o.main) : { skip: "", from: o.base };
  if (mine.skip) return stop(mine.skip, o.pr && (stands || clean));
  const g = gather(o.base, o.head, IO.cwd, mine.from);
  if (!g.parts.length) return stop("no code to read in this change", o.pr && g.notRead.every(x => x.why === "not code" || x.why === "binary") && (stands || clean));
  while (g.parts.length > CAP - st.reviews) g.notRead.unshift(...g.parts.pop().files.map(f => ({ file: f.piece ? `${f.file} (piece ${f.piece[0]} of ${f.piece[1]})` : f.file, why: "over the size of one review" })));   // what is left of the month
  const { api, why } = await IO.claude.client(env, { timeout: 15 * 60000 });
  if (!api) { await tell("api", o, { why }); return stop(why); }
  const got = Array(g.parts.length).fill(null), one = async i => {
    const r = await IO.claude.ask(api, request(g, o, i)); if (r.error) return { error: r.error };
    const a = IO.claude.answer(r.msg), reply = J(a.text), u = IO.claude.usage(r.msg);
    return reply ? { ...check(reply, g.parts[i]), u } : { error: { why: a.why || "an answer that is not JSON" }, u };
  };
  for (let i = 0; i < got.length && !got.some(x => x?.error?.key); i += AT_ONCE) await Promise.all(got.slice(i, i + AT_ONCE).map(async (_, k) => { got[i + k] = await one(i + k); }));
  const good = got.filter(x => x && !x.error), bad = got.map((x, i) => ({ x, i })).filter(({ x }) => !x || x.error), first = bad.find(({ x }) => x)?.x.error;
  if (first?.key || !good.length) { await tell(first?.key ? "key" : "api", o, { why: first?.why }); if (!good.length) return stop(`the API: ${first?.why}`); }
  for (const { x, i } of bad) g.notRead.unshift(...g.parts[i].files.map(f => ({ file: f.piece ? `${f.file} (piece ${f.piece[0]} of ${f.piece[1]})` : f.file, why: `the API: ${x?.error?.why || "stopped after an error"}` })));   // the rest was read: its points stand
  const kept = good.flatMap(x => x.kept).sort(order), dropped = good.flatMap(x => x.dropped), gist = good.map(x => x.note), at = now.toISOString();
  const u = got.filter(x => x?.u).reduce((s, { u }) => { for (const k of Object.keys(u)) if (typeof u[k] === "number") s[k] = (s[k] || 0) + u[k]; return s; }, {});
  const seen = new Set(g.parts.flatMap((p, i) => got[i] && !got[i].error ? p.files.map(f => f.file) : []));
  const earlier = last?.all || [];
  const rep = { v: V, at, branch: o.branch, kind: o.kind, ...(o.pr ? { pr: o.pr, since, earlier } : {}), base: o.base, head: o.head, run: o.run || "", files: seen.size, parts: g.parts.length, notRead: g.notRead, note: gist, points: kept, dropped };
  const md = reportMd(rep), dir = path.join(o.out, folder(o.branch));
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(o.out, "usage"), { recursive: true });
  fs.writeFileSync(path.join(dir, `${o.head.slice(0, 7)}.md`), md); fs.writeFileSync(path.join(dir, "latest.md"), md);
  fs.writeFileSync(path.join(dir, `${o.head.slice(0, 7)}.json`), JSON.stringify(rep, null, 1));
  fs.writeFileSync(path.join(o.out, "usage", `${at.replace(/[:.]/g, "-")}.enc.json`), seal({ at, branch: o.branch, model: MODEL, tokens: u, usd: +cost(u).toFixed(4) }));
  st.reviews += got.filter(Boolean).length; if (!bad.length) st.done[o.head] = at;   // a part that was not read: another run of this commit, or the next push, reads again
  const ans = answer(kept, { files: seen.size, unread: g.notRead.filter(x => /^(too big|over the size|the API)/.test(x.why)).length, since, earlier });
  if (o.pr) {   // the newest 60 pull requests
    if (!bad.length) { delete st.prs[o.pr]; st.prs[o.pr] = { at, head: o.head, ...ans, all: [...earlier, { sha: o.head.slice(0, 7), n: kept.length, high: highs(kept) }].slice(-20) }; }
    st.prs = Object.fromEntries(Object.entries(st.prs).sort(([, a], [, b]) => a.at.localeCompare(b.at)).slice(-60));
    result(ans, md);
  }
  for (const [k, t] of Object.entries(st.done)) if (IO.now() - Date.parse(t) > 120 * 864e5) delete st.done[k];   // four months is enough
  fs.writeFileSync(statePath, JSON.stringify(st, null, 1));
  summary(md);
  say(`diff review ${o.branch} ${o.head.slice(0, 7)}: ${seen.size} files read${g.parts.length > 1 ? ` in ${g.parts.length} parts` : ""}, ${g.notRead.length} not read, ${kept.length} points (${highs(kept)} high), ${dropped.length} dropped`);
  for (const p of kept.slice(0, 20)) say(`::notice file=${p.file},line=${p.line},title=Diff review: ${p.rule} (${p.severity})::${clip(p.what, 300)}`);
  const high = highs(kept);
  if (high && !o.pr) {   // a pull request has its check, where the release is decided
    const sha = o.head.slice(0, 8), key = `code:${folder(o.branch)}` + (/[a-f]/.test(sha) ? `:${sha}` : "");
    await tell("points", o, { key, high, all: kept.length, link: `${repoUrl(env)}/blob/diff-review-out/${folder(o.branch)}/${o.head.slice(0, 7)}.md` });
  }
  await tell("clean", o);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, "wrote=1\n");
  return 0;
}

function args(argv) {
  const o = { kind: "push" };
  for (let i = 0; i < argv.length; i++) { const k = argv[i].replace(/^--/, ""); if (["base", "head", "branch", "kind", "out", "run", "main", "pr", "result"].includes(k)) o[k] = argv[++i]; }
  return o;
}

// ---- self-test: a made-up repository and a fake API, nothing leaves the machine
async function selftest() {
  let bad = 0; const print = IO.out, ok = (c, m) => { print((c ? "ok   " : "FAIL ") + m); if (!c) bad++; };
  const os = await import("node:os"), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dr-")), repo = path.join(tmp, "repo"), out = path.join(tmp, "out");
  const keys = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }), pub = keys.publicKey.export({ type: "spki", format: "pem" });
  const open = f => { const e = J(fs.readFileSync(f, "utf8"));
    const k = crypto.privateDecrypt({ key: keys.privateKey, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, Buffer.from(e.ek, "base64"));
    const d = crypto.createDecipheriv("aes-256-gcm", k, Buffer.from(e.iv, "base64")); d.setAuthTag(Buffer.from(e.tag, "base64")); return J(Buffer.concat([d.update(Buffer.from(e.data, "base64")), d.final()]).toString()); };
  const g = (...a) => IO.git(a, repo).trim(), put = (f, s) => { fs.mkdirSync(path.dirname(path.join(repo, f)), { recursive: true }); fs.writeFileSync(path.join(repo, f), s); };
  fs.mkdirSync(repo); g("init", "-q", "-b", "main"); g("config", "user.email", "t@t.invalid"); g("config", "user.name", "t");
  const page = Array.from({ length: 120 }, (_, i) => `<p id="l${i + 1}">line ${i + 1}</p>`);
  put("index.html", page.join("\n") + "\n"); put("sw.js", "const SHELL = 'luchit-shell-1.0';\n"); put("data/big.json", "{}\n"); put("logo.png", "x");
  g("add", "-A"); g("commit", "-q", "-m", "base"); const base = g("rev-parse", "HEAD");
  page[59] = `<p id="l60" class="name" style="white-space:nowrap;text-overflow:ellipsis">טויוטה COROLLA</p>`; page.splice(100, 1);
  put("index.html", page.join("\n") + "\n"); put("data/big.json", '{"a":1}\n'); put("logo.png", "y"); put(".github/scripts/x.mjs", "export const a = 1;\n");
  g("add", "-A"); g("commit", "-q", "-m", "a name on one line"); const head = g("rev-parse", "HEAD");

  // pure parts
  ok(JSON.stringify(pick(["worker/a.js", "README.md", ".github/scripts/a.mjs", "index.html", "data/x.json", "model/stats.json", "a.png", "sw.js", "terms/index.html", "android/b.kt"]).read) === '["index.html","sw.js","android/b.kt","worker/a.js","terms/index.html",".github/scripts/a.mjs","README.md"]', "pick: the app first, then what people read, then the bots; data and pictures left out");
  const t = touched("@@ -10,3 +10,4 @@\n a\n-b\n+c\n+d\n e\n@@ -40,2 +41,1 @@\n x\n-y\n");
  ok([...t].sort((a, b) => a - b).join() === "11,12,42", "touched: added lines and where a line was removed");
  ok(near(t, 15) && !near(t, 16) && near(t, 39) && !near(t, 38), `near: within ${NEAR} lines`);
  const gg = gather(base, head, repo);
  ok(gg.files.join() === "index.html,.github/scripts/x.mjs" && gg.parts.length === 1 && gg.notRead.map(x => x.file).sort().join() === "data/big.json,logo.png", "gather: code read, data and pictures listed as not read");
  ok(gg.parts[0].files[0].lines.has(60) && gg.parts[0].files[0].lines.has(101) && !/read in \d+ parts/.test(request(gg, { branch: "next", kind: "push" }).messages[0].content[0].text) && /^Branch: next/.test(request(gg, { branch: "next", kind: "push" }).messages[0].content[0].text), "gather: the touched lines of index.html; the request names the branch");
  // what the new lines use and the diff does not show
  { const w = ["const DUE = { day: 24,", "  ttl: 48 };", "async function canWait(env) {", "  if (!env.KV) return false;", "  return true;", "}", "const twice = (a, b) => a * 2;", ...Array.from({ length: 60 }, (_, i) => `// ${i}`), "function shownOne() { return 1; }", "export function go(env) {", "  return 0;", "}"];
    const after = [...w]; after[after.length - 2] = "  return canWait(env) && twice(DUE.day) + shownOne() + env.go(1) + parseInt(\"2\") + (() => 1)();";
    const d = ["@@ -68,4 +68,4 @@", " function shownOne() { return 1; }", " export function go(env) {", "-  return 0;", "+" + after.at(-2), " }"].join("\n"), r = called(d, after.join("\n"));
    ok(r.map(x => `${x.name}:${x.line}`).join() === "canWait:3,twice:7,DUE:1" && r[0].text.split("\n").length === 4 && r[1].text === w[6] && r[2].text === w.slice(0, 2).join("\n"), "called: the functions and constants the new line uses, whole; not the one the diff shows, a method or a builtin " + JSON.stringify(r.map(x => x.name)));
    ok(called("@@ -1,1 +1,2 @@\n fun a() {\n+  val x = tidy(1)\n", "fun a() {\n  val x = tidy(1)\n}\n\nfun tidy(n: Int): Int = n\n")[0]?.line === 5, "called: Kotlin too");
    const two = ["function f() {", "  const at = x => 1;", "  return at(1);", "}", "function g() {", "  const at = x => 2;", ...Array.from({ length: 9 }, () => "  //"), "  return at(3);", "}"].join("\n");
    ok(called("@@ -16,1 +16,1 @@\n-  return 0;\n+  return at(3);", two)[0].line === 6, "called: of two with one name, the nearest above");
    put("worker/w.js", w.join("\n") + "\n"); g("add", "-A"); g("commit", "-q", "-m", "a worker"); const b0 = g("rev-parse", "HEAD"); put("worker/w.js", after.join("\n") + "\n"); g("add", "-A"); g("commit", "-q", "-m", "it waits"); const h0 = g("rev-parse", "HEAD");
    const x = gather(b0, h0, repo), t = request(x, { branch: "next", kind: "push" }).messages[0].content[0].text;
    ok(x.parts[0].refs.length === 3 && t.includes("For reference, what the new lines use") && t.indexOf("=== worker/w.js:3\nasync function canWait(env) {") > t.indexOf("+  return canWait(env)") && !/For reference/.test(request(gg, { branch: "next", kind: "push" }).messages[0].content[0].text), "the request: the diff, then what it uses; nothing when it uses nothing of the file");
    { const all = REF.all; REF.all = 130; ok(gather(b0, h0, repo).parts[0].refs.map(x => x.name).join() === "canWait,twice", "and not more than its share"); REF.all = all; }
    g("reset", "-q", "--hard", head); }
  const p = request(gg, { branch: "next", kind: "push" });
  ok(p.model === MODEL && p.output_config.effort === "medium" && p.output_config.format.type === "json_schema" && p.system[0].cache_control && !("temperature" in p) && !("thinking" in p),
    "request: Opus, effort medium, a JSON schema, a cached instruction, no sampling, thinking left to the model");
  ok(RULES.length === 10 && RULE_IDS.every(r => SYSTEM.includes(`[${r}]`)) && /cutHtml/.test(SYSTEM) && /ga4-admin/.test(SYSTEM) && /app-wiring/.test(SYSTEM), "the instruction carries every rule");
  const c = check({ note: "n", points: [
    { file: "index.html", line: 60, rule: "rtl", severity: "high", confidence: "sure", what: "nowrap cuts the start of COROLLA", fix: "cutHtml" },
    { file: "index.html", line: 30, rule: "bug", severity: "low", confidence: "likely", what: "untouched", fix: "-" },
    { file: "other.js", line: 1, rule: "bug", severity: "high", confidence: "sure", what: "not in diff", fix: "-" },
    { file: "index.html", line: 101, rule: "nope", severity: "high", confidence: "sure", what: "bad rule", fix: "-" } ] }, gg.parts[0]);
  ok(c.kept.length === 1 && c.kept[0].line === 60 && c.dropped.map(d => d.why).join("|") === "a line the change did not touch|a file the diff does not show|an unknown rule or severity", "check: only points on touched lines, in the diff, with a known rule");

  // whole runs through a fake API
  const fake = { calls: [], answer: null, error: null };
  const reply = obj => ({ stop_reason: "end_turn", content: [{ type: "thinking", thinking: "" }, { type: "text", text: JSON.stringify(obj) }], usage: { input_tokens: 9000, output_tokens: 700, cache_read_input_tokens: 2000 } });
  const told = [], logs = [];
  Object.assign(IO, { env: { ANTHROPIC_API_KEY: "test", GITHUB_REPOSITORY: "o/r" }, out: s => logs.push(s), pub: () => pub, cwd: repo, now: () => Date.parse("2026-11-02T10:00:00Z"),
    router: async () => ({ alert: async (lv, key) => { told.push(`${lv} ${key}`); return { delivered: true }; }, resolve: async q => { told.push("resolve " + q.join("+")); return 1; } }),
    claude: { ...claude, client: async env => env.ANTHROPIC_API_KEY ? { api: {}, why: "" } : { api: null, why: "no ANTHROPIC_API_KEY" },
      ask: async (api, q) => { fake.calls.push(q); return fake.error ? { error: fake.error } : { msg: reply(fake.answer) }; } } });
  const go = (extra = {}) => run({ base, head, branch: "next", kind: "push", out, run: "https://example.invalid/run/1", ...extra });
  fake.answer = { note: "one name on one line", points: [c.kept[0], { file: "index.html", line: 30, rule: "bug", severity: "low", confidence: "likely", what: "untouched", fix: "-" }] };
  ok(await go() === 0 && fake.calls.length === 1, "a review: one request");
  const md = fs.readFileSync(path.join(out, "next", `${head.slice(0, 7)}.md`), "utf8"), st = J(fs.readFileSync(path.join(out, "state.json"), "utf8"));
  ok(/1 points, 1 high/.test(md) && md.includes(`https://github.com/o/r/blob/${head}/index.html#L60`) && /Dropped .*: 1/.test(md) && /data\/big\.json/.test(md), "the report: the point with its link, the dropped one counted, what was not read");
  ok(fs.readFileSync(path.join(out, "next", "latest.md"), "utf8") === md && st.reviews === 1 && st.done[head] && st.month === "2026-11", "latest.md and the state");
  const sh = head.slice(0, 8), want = `code:next${/[a-f]/.test(sh) ? ":" + sh : ""}`;
  ok(told.join() === `summary ${want},resolve ai:diff+ai:key`, "a high point tells the router (summary), a good review closes ai:diff and ai:key");
  ok(!/usd|\$|input_tokens|cacheRead/i.test(md + JSON.stringify(st)), "public files: no dollars and no tokens");
  { const u = fs.readdirSync(path.join(out, "usage")); const s = open(path.join(out, "usage", u[0])); ok(u.length === 1 && s.tokens.input === 9000 && s.usd > 0 && s.model === MODEL, "the usage is sealed and opens with the private key"); }
  ok(logs.some(l => l.startsWith("::notice file=index.html,line=60,")), "a notice on the line in the run");
  fake.calls.length = 0; told.length = 0; logs.length = 0;
  ok(await go() === 0 && !fake.calls.length && /reviewed already/.test(logs.at(-1)), "the same commit again: skipped, no request");
  for (const [env, re] of [[{ DIFF_REVIEW: "off", ANTHROPIC_API_KEY: "x" }, /DIFF_REVIEW=off/], [{}, /no ANTHROPIC_API_KEY/]]) {
    IO.env = env; logs.length = 0; ok(await go({ head: base }) === 0 && !fake.calls.length && re.test(logs.at(-1)), "skipped quietly: " + re.source); }
  IO.env = { ANTHROPIC_API_KEY: "test" };
  logs.length = 0; ok(await go({ head: base }) === 0 && /no code/.test(logs.at(-1)), "nothing changed: skipped");
  logs.length = 0; ok(await go({ head: "main; rm -rf /" }) === 0 && /no base and head/.test(logs.at(-1)), "a head that is not a commit id: skipped");
  // API trouble: nothing written, the router told
  const g2 = () => { put("sw.js", `const SHELL = 'luchit-shell-${Math.random()}';\n`); g("commit", "-q", "-am", "x"); return g("rev-parse", "HEAD"); };
  fake.error = { why: "529 server", key: false }; told.length = 0; let h2 = g2();
  ok(await go({ head: h2 }) === 0 && told.join() === "summary ai:diff" && !J(fs.readFileSync(path.join(out, "state.json"), "utf8")).done[h2], "an API error: ai:diff (summary), the commit waits");
  fake.error = { why: "401 key", key: true }; told.length = 0;
  ok(await go({ head: h2 }) === 0 && told.join() === "day ai:key", "the key: ai:key (day)");
  fake.error = null; fake.answer = { note: "clean", points: [] }; told.length = 0;
  ok(await go({ head: h2 }) === 0 && told.join() === "resolve ai:diff+ai:key" && /No points\./.test(fs.readFileSync(path.join(out, "next", `${h2.slice(0, 7)}.md`), "utf8")), "a clean change: no points, no alert, ai:diff and ai:key closed");
  // the cap
  { const s = J(fs.readFileSync(path.join(out, "state.json"), "utf8")); s.reviews = CAP; fs.writeFileSync(path.join(out, "state.json"), JSON.stringify(s)); }
  fake.calls.length = 0; logs.length = 0; const h3 = g2();
  ok(await go({ head: h3 }) === 0 && !fake.calls.length && /requests are used/.test(logs.at(-1)), "the month's cap: skipped");
  IO.now = () => Date.parse("2026-12-01T10:00:00Z");
  ok(await go({ head: h3 }) === 0 && fake.calls.length === 1 && J(fs.readFileSync(path.join(out, "state.json"), "utf8")).reviews === 1, "a new month: the count starts again");
  // a long file is read in pieces, every change in one of them, and a change is never cut
  { const l = (i, w) => `<p id="r${i}">${w} ${"word ".repeat(40)}</p>`, long = Array.from({ length: 9000 }, (_, i) => l(i, "a")); put("android/long.html", long.join("\n") + "\n"); g("add", "-A"); g("commit", "-q", "-m", "long"); const a0 = g("rev-parse", "HEAD");
    for (let i = 20; i < 9000; i += 40) long[i] = l(i, "changed"); put("android/long.html", long.join("\n") + "\n"); put("sw.js", "const SHELL = 'luchit-shell-2.0';\n"); g("commit", "-q", "-am", "225 places"); const a1 = g("rev-parse", "HEAD");
    const d = IO.git(["diff", "-U8", a0, a1, "--", "android/long.html"], repo), c = cut(d, PART), all = new Set(c.flatMap(x => [...touched(x)]));
    ok(d.length > 3 * PART && c.length === 5 && c.every(x => x.length <= PART && x.startsWith("diff --git") && /^@@ /m.test(x)) && [...touched(d)].every(n => all.has(n)) && c.reduce((n, x) => n + x.split(/^@@ /m).length - 1, 0) === 225, "cut: whole changes only, all of them, the file's header on every piece " + c.map(x => x.length));
    ok(cut("diff --git a b\n@@ -1 +1 @@\n-a\n+b\n", 10).length === 1 && cut("short", 10).length === 1, "cut: one change is not cut, and a short diff stays as it is");
    const b = gather(a0, a1, repo), text = i => request(b, { branch: "next", kind: "release" }, i).messages[0].content[0].text;
    ok(b.parts.length === 5 && b.files.join() === "sw.js,android/long.html" && !b.notRead.length && b.parts.every(p => p.chars <= PART), "gather: a long page is read whole, in parts " + b.parts.length);
    ok(/this is part 2\./.test(text(1)) && /android\/long\.html \(piece 2 of 5\)/.test(text(1)) && /In the other parts: sw\.js/.test(text(1)) && !/In the other parts/.test(text(b.parts.findIndex(p => p.files.some(f => f.file === "sw.js")))), "a part says which it is, what is cut and what is elsewhere");
    // the run: one request a part, points from every part, and a point on a line that was shown in another part falls
    const at = b.parts.map(p => [...p.files.find(f => f.file === "android/long.html").lines].at(-1)), P = (line, what) => ({ file: "android/long.html", line, rule: "bug", severity: "high", confidence: "sure", what, fix: "-" });
    IO.env = { ANTHROPIC_API_KEY: "test", GITHUB_REPOSITORY: "o/r" }; IO.now = () => Date.parse("2026-12-01T11:00:00Z"); const was = J(fs.readFileSync(path.join(out, "state.json"), "utf8")).reviews, ask = IO.claude.ask, before = new Set(fs.readdirSync(path.join(out, "usage")));
    const part = q => +/this is part (\d+)/.exec(q.messages[0].content[0].text)[1] - 1;
    IO.claude.ask = async (api, q) => { fake.calls.push(q); return { msg: reply({ note: `part ${part(q)}`, points: [P(at[part(q)], "here"), P(at[(part(q) + 1) % 5], "elsewhere")] }) }; };
    fake.calls.length = 0; await go({ base: a0, head: a1, kind: "release" });
    const r = J(fs.readFileSync(path.join(out, "next", `${a1.slice(0, 7)}.json`), "utf8")), md = fs.readFileSync(path.join(out, "next", "latest.md"), "utf8"), st = J(fs.readFileSync(path.join(out, "state.json"), "utf8"));
    ok(fake.calls.length === 5 && r.points.length === 5 && r.dropped.length === 5 && r.parts === 5 && r.files === 2 && /2 files read in 5 parts/.test(md) && /> part 0[\s\S]*> part 4/.test(md) && st.reviews === was + 5 && st.done[a1], "a run in parts: every part's points, five requests of the month " + JSON.stringify([fake.calls.length, r.points.length, r.dropped.length, st.reviews - was]));
    const fresh = fs.readdirSync(path.join(out, "usage")).filter(f => !before.has(f)); ok(fresh.length === 1 && open(path.join(out, "usage", fresh[0])).tokens.input === 45000, "and what the five cost, in one sealed file");
    // a part that failed: the others' points stand, its lines are said to be unread, and the commit is not done
    put("android/long.html", long.join("\n").replaceAll("changed", "changed2") + "\n"); g("commit", "-q", "-am", "again"); const a2 = g("rev-parse", "HEAD"); told.length = 0; IO.now = () => Date.parse("2026-12-01T12:00:00Z");
    IO.claude.ask = async (api, q) => part(q) === 3 ? { error: { why: "529 server", key: false } } : { msg: reply({ note: "n", points: [P(at[part(q)], "here")] }) };
    const res = path.join(tmp, "part.json"); await go({ base: a1, head: a2, kind: "release", result: res, pr: "99" });
    const r2 = J(fs.readFileSync(path.join(out, "next", `${a2.slice(0, 7)}.json`), "utf8")), s2 = J(fs.readFileSync(path.join(out, "state.json"), "utf8")), an = J(fs.readFileSync(res, "utf8"));
    ok(r2.points.length === 4 && r2.notRead[0].why === "the API: 529 server" && /piece \d of 5/.test(r2.notRead[0].file) && !s2.done[a2] && !s2.prs["99"] && an.conclusion === "neutral" && /1 not read/.test(an.title), "one part failed: the rest stands, the answer says so, and the next run reads again " + JSON.stringify([r2.points.length, an.title]));
    IO.claude.ask = async () => ({ error: { why: "401 key", key: true } }); told.length = 0; logs.length = 0; await go({ base: a1, head: a2, kind: "release" }); ok(told.join() === "day ai:key" && /the API: 401 key/.test(logs.at(-1)), "the key failed: told once, nothing written");
    IO.claude.ask = ask; g("reset", "-q", "--hard", h3); }
  // what is not sent: one change longer than two requests, a long text, the page's data files; the scripts of the bots are read however long
  put(".github/scripts/big.mjs", "x".repeat(FILE_MAX + 10) + "\n"); put("worker/dump.js", "x".repeat(2 * PART + 10) + "\n"); put("notes.md", "x".repeat(FILE_MAX + 10) + "\n"); put("models.json", "{}\n"); put("sitemap.xml", "<x/>\n");
  g("add", "-A"); g("commit", "-q", "-m", "big"); const h4 = g("rev-parse", "HEAD");
  { const b = gather(h3, h4, repo); ok(b.notRead.map(x => x.file + ":" + x.why).sort().join() === "models.json:not code,notes.md:too big to read,sitemap.xml:not code,worker/dump.js:too big to read" && b.files.join() === ".github/scripts/big.mjs", "what is too long is said, by name " + JSON.stringify(b.notRead)); }
  // pages of one generator: the one that changed most is read, the others are one line, and that is not "not read"
  { for (let i = 0; i < 6; i++) put(`model/m${i}/index.html`, "<p>a</p>\n".repeat(i === 4 ? 9 : 3)); for (let i = 0; i < 3; i++) put(`guide/g${i}/index.html`, "<p>g</p>\n"); g("add", "-A"); g("commit", "-q", "-m", "pages"); const p0 = g("rev-parse", "HEAD"), b = gather(h4, p0, repo);
    ok(b.files.join() === "guide/g0/index.html,guide/g1/index.html,guide/g2/index.html,model/m4/index.html" && b.notRead.length === 1 && b.notRead[0].file === "model/*/index.html, 5 more" && /model\/m4\/index\.html, which stands/.test(b.notRead[0].why) && !/^(too big|over the size|the API)/.test(b.notRead[0].why), "six pages of one generator: the longest change is read, five are named together; three are all read");
    g("reset", "-q", "--hard", h4); }
  // more than one review holds: the first parts are read, the rest is named
  { for (let i = 0; i < PARTS + 2; i++) put(`worker/w${String(i).padStart(2, "0")}.js`, "x".repeat(PART - 5000) + "\n"); g("add", "-A"); g("commit", "-q", "-m", "a lot"); const b = gather(h4, g("rev-parse", "HEAD"), repo);
    ok(b.parts.length === PARTS && b.notRead.filter(x => x.why === "over the size of one review").length === 2, "over the size of one review: said, not sent"); g("reset", "-q", "--hard", h4); }
  // a push that merges main in: main's commits are not read again
  { g("checkout", "-q", "-b", "next"); const nb = g("rev-parse", "HEAD"); g("checkout", "-q", "main");
    put("worker/main-only.js", "export const fromMain = 1;\n"); g("add", "-A"); g("commit", "-q", "-m", "on main"); g("checkout", "-q", "next");
    g("merge", "-q", "--no-edit", "main"); const m1 = g("rev-parse", "HEAD");
    ok(own(nb, m1, "main", repo).skip === "only main's commits (a merge of main into the branch)", "a merge of main alone: nothing to read");
    IO.env = { ANTHROPIC_API_KEY: "test" }; fake.calls.length = 0; logs.length = 0; IO.now = () => Date.parse("2026-12-02T10:00:00Z");
    ok(await go({ base: nb, head: m1, main: "main" }) === 0 && !fake.calls.length && /only main's commits/.test(logs.at(-1)), "the run skips it, no request");
    put("index.html", fs.readFileSync(path.join(repo, "index.html"), "utf8").replace("line 5<", "line five<")); g("commit", "-q", "-am", "own"); const m2 = g("rev-parse", "HEAD");
    g("checkout", "-q", "main"); put("worker/main-two.js", "export const two = 2;\n"); g("add", "-A"); g("commit", "-q", "-m", "main again"); g("checkout", "-q", "next");
    g("merge", "-q", "--no-edit", "main"); const m3 = g("rev-parse", "HEAD"), o3 = own(m1, m3, "main", repo), g3 = gather(m1, m3, repo, o3.from);
    ok(!o3.skip && o3.mine === 1 && o3.all === 2 && g3.files.join() === "index.html" && g3.parts[0].files[0].lines.has(5), "own commits and main's: only the own lines are read");
    ok(own(m1, m2, "main", repo).from === m1, "own commits only: the plain range");
    ok(own(base, head, "main", repo, ).skip !== "" && own(m2, m2, "main", repo).skip === "", "commits already on main: skipped; an empty range: nothing to skip for"); }
  // a pull request: everything it adds to main, then only what was added since; the answer goes to its check, not to the router
  { const res = path.join(tmp, "answer.json"), ans = () => J(fs.readFileSync(res, "utf8")), sent = () => fake.calls.at(-1).messages[0].content[0].text;
    g("checkout", "-q", "main"); g("checkout", "-q", "-b", "feat"); const from = g("rev-parse", "HEAD"), edit = (a, b) => put("index.html", fs.readFileSync(path.join(repo, "index.html"), "utf8").replace(a, b));
    const push = m => { g("add", "-A"); g("commit", "-q", "-m", m); return g("rev-parse", "HEAD"); };
    const pr = (h, extra = {}) => run({ pr: "7", base: g("merge-base", "main", h), head: h, branch: "product/x", kind: "pr", main: "main", out, result: res, run: "https://example.invalid/run/2", ...extra });
    edit("line 10<", "line ten<"); const p1 = push("line ten"); fake.calls.length = 0; told.length = 0; IO.now = () => Date.parse("2026-12-23T10:00:00Z");
    fake.answer = { note: "n", points: [{ file: "index.html", line: 10, rule: "bug", severity: "high", confidence: "sure", what: "wrong word", fix: "-" }] };
    await pr(p1);
    ok(fake.calls.length === 1 && /everything it adds to main/.test(sent()) && /line ten/.test(sent()) && ans().title === "1 point, 1 high, in 1 file" && ans().conclusion === "neutral" && /index\.html#L10/.test(ans().summary), "a pull request: all of it is read, and the answer is one line and the report");
    ok(told.join() === "resolve ai:diff+ai:key", "a high point on a pull request is in its check, not in the router");
    fake.calls.length = 0; await pr(p1); ok(!fake.calls.length && ans().title === "1 point, 1 high, in 1 file" && ans().conclusion === "neutral" && /index\.html#L10/.test(ans().summary) && !("text" in ans()), "the same commit again: nothing sent, the same answer with its points");
    put("sw.js", "const SHELL = 'luchit-shell-9.0';\n"); const p2 = push("shell"); fake.answer = { note: "clean", points: [] }; await pr(p2);
    ok(fake.calls.length === 1 && /what was added since the last review/.test(sent()) && /luchit-shell-9/.test(sent()) && !/line ten/.test(sent()) && ans().title === `no points in 1 file changed since ${p1.slice(0, 7)}; 1 before it, 1 high` && ans().conclusion === "neutral"
      && new RegExp(`\\[${p1.slice(0, 7)}\\]\\([^)]*/blob/diff-review-out/product-x/${p1.slice(0, 7)}\\.md\\) 1 point, 1 high`).test(ans().summary), "a later push: only what was added is read, with a link to the review before it");
    g("checkout", "-q", "main"); put("worker/main-three.js", "export const three = 3;\n"); push("main moves"); g("checkout", "-q", "feat"); g("merge", "-q", "--no-edit", "main"); fake.calls.length = 0; await pr(g("rev-parse", "HEAD"));
    ok(!fake.calls.length && /^no points in 1 file changed since /.test(ans().title) && /The last review here:[\s\S]*Earlier on this pull request/.test(ans().summary), "main merged in: nothing to read, the last answer stands");
    { const a = answer([], { files: 2, since: "abcdef0", earlier: [{ n: 2, high: 0 }] }), b = answer([], { files: 3, earlier: [{ n: 3, high: 1 }] }), c = answer([], { files: 3, unread: 1 });
      ok(a.conclusion === "success" && a.title === "no points in 2 files changed since abcdef0; 2 before it" && b.conclusion === "success" && b.title === "no points in 3 files" && c.conclusion === "neutral" && c.title === "no points in 3 files, 1 not read",
        "no high point before it: green; a rewritten branch starts afresh; a file too long to read is said and is not green"); }
    g("reset", "-q", "--hard", from); edit("line 12<", "line twelve<"); const p3 = push("again"); await pr(p3);
    ok(fake.calls.length === 1 && /everything it adds to main/.test(sent()) && ans().title === "no points in 1 file", "a rewritten branch: everything is read again");
    IO.env = {}; edit("line 14<", "line fourteen<"); await pr(push("more")); ok(ans().conclusion === "neutral" && /^not read: no ANTHROPIC_API_KEY/.test(ans().title), "no key: the check says it was not read");
    IO.env = { ANTHROPIC_API_KEY: "test" }; put("logo.png", "z"); g("reset", "-q", "--hard", from); put("logo.png", "zz"); fs.rmSync(res); await pr(push("a picture"), { pr: "8" });
    ok(ans().conclusion === "success" && ans().title === "no code to read", "pictures only: no code to read, green"); }
  fs.rmSync(tmp, { recursive: true, force: true });
  print(bad ? `selftest: ${bad} failed` : "selftest: all passed");
  return bad ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("diff-review.mjs")) {
  const a = process.argv.slice(2);
  let code = 0;
  try { code = a[0] === "selftest" ? await selftest() : await run(args(a)); }
  catch (e) { IO.out(`::error title=Diff review::it stopped on its own error (${String(e && e.message || e).replace(/\d[\d,.\-]{3,}\d/g, "#").slice(0, 160)}), not on a finding`); code = 1; }
  process.exit(code);
}
