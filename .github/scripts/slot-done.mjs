#!/usr/bin/env node
// slot-done.mjs: was this cron slot already run? For a bot where a second run costs (a Claude call) or sends twice (ops thread, 3.11.2026).
// From 1.11.2026 GitHub starts scheduled runs hours late or not at all, and the backup clock in luchit-uptime starts a late bot by hand
// (workflow_dispatch with the input "schedule" = the cron line, so the bot acts as that line). When GitHub's own run comes after all, or
// both start together, the later one finds the earlier here and does nothing.
//   A run of the slot: this workflow on main, created since the line's last fire and before this run, whose run name holds "(<the line>)"
//   (so a test run by hand never counts), not failed, cancelled or skipped (a failed one is retried by the next).
// The workflow, three changes and one step:
//   on.workflow_dispatch.inputs.schedule: { type: string, default: "" }        the clock passes its cron line here
//   run-name: <name>${{ (github.event.schedule || inputs.schedule) && format(' ({0})', github.event.schedule || inputs.schedule) || '' }}
//   github.event.schedule -> (github.event.schedule || inputs.schedule) wherever the line picks what the run does
//   - id: slot                                                                 first step of the job; later steps: if: steps.slot.outputs.done != '1'
//     run: node .github/scripts/slot-done.mjs
//     env: { GITHUB_TOKEN: "${{ github.token }}", SLOT: "${{ github.event.schedule || inputs.schedule }}" }   (the job needs actions: read)
// SLOT_SAME (ops 22.12.2026, with product, data and SEO; Dudu approved the ops review's plan 22.12): the daily checks. The later run stands
// down only when the earlier one passed on the same code. The value is the list of files the check depends on, separated by spaces
// ("dir/**" = everything under dir), or the word pull_request = the list under this workflow's own on.pull_request.paths (one line), so
// a guardian's filter is written once. The newest green run of the slot counts, and no run of the workflow on the branch may have failed
// after it. Used in a job of its own ("slot") that the checks need: a job that did nothing must not read as a check that passed
// (failure-alert.yml, "recovered", closes a failure only when the job that failed ran). The job needs contents: read as well.
// Env: GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_WORKFLOW_REF (set by GitHub), SLOT, SLOT_SAME. No SLOT = not a slot: done=0.
// Writes done=1|0 to GITHUB_OUTPUT. Never fails the step: any error = done=0, the bot runs as it would without the clock.
// Run: node .github/scripts/slot-done.mjs [selftest]
//      node .github/scripts/slot-done.mjs passed <workflow file> <run id>   for failure-alert.yml: prints the run that passed on main on the
//      same code (its on.pull_request.paths) in the 30 hours before this one, or nothing. An error prints nothing and ends 1
import fs from "node:fs";

// the last time a cron line (UTC: minute hour day-of-month month weekday; numbers, lists, ranges and *) fired at or before now; 0 = none in
// 40 days. The same as clockSlot() in worker/uptime/worker.js (the selftest compares them).
export function lastFire(cron, now) {
  const f = String(cron).trim().split(/\s+/);
  const set = (s, wd) => { if (s === "*") return null; const o = new Set(); for (const p of String(s).split(",")) { const [a, b = a] = p.split("-").map(Number); for (let i = a; i <= b; i++) o.add(wd && i === 7 ? 0 : i); } return o; };
  const [mi, ho, dm, mo, dw] = f.length === 5 ? f.map((v, i) => set(v, i === 4)) : [new Set(), null, null, null, null];
  const has = (S, v) => !S || S.has(v), mins = [...(mi || Array.from({ length: 60 }, (_, i) => i))].sort((a, b) => b - a);
  for (let t = Math.floor(now / 36e5) * 36e5, end = now - 40 * 864e5; t > end; t -= 36e5) {
    const d = new Date(t), day = dm && dw ? dm.has(d.getUTCDate()) || dw.has(d.getUTCDay()) : has(dm, d.getUTCDate()) && has(dw, d.getUTCDay());
    if (!day || !has(mo, d.getUTCMonth() + 1) || !has(ho, d.getUTCHours())) continue;
    for (const m of mins) if (t + m * 6e4 <= now) return t + m * 6e4;
  }
  return 0;
}

const BAD = new Set(["failure", "cancelled", "skipped", "timed_out", "startup_failure", "action_required"]), FAILED = new Set(["failure", "timed_out", "startup_failure"]);
// the earlier run of the same slot, or null. runs: the API's list; me: this run (id, created_at). The first one; newest: the last one
// (SLOT_SAME: a run started by hand after a change has already checked the new code)
export function earlier(runs, me, slotLine, slotT, newest = false) {
  const mt = Date.parse(me.created_at), tag = `(${String(slotLine).trim()})`;
  return (runs || []).filter(r => r.id !== me.id && String(r.display_title || "").includes(tag) && !BAD.has(r.conclusion)
    && Date.parse(r.created_at) >= slotT && (Date.parse(r.created_at) < mt || Date.parse(r.created_at) === mt && r.id < me.id))
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)).at(newest ? -1 : 0) || null;
}

async function api(path, env, raw = false) {
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPOSITORY}/${path}`, { signal: AbortSignal.timeout(15000),
    headers: { authorization: `Bearer ${env.GITHUB_TOKEN}`, accept: `application/vnd.github${raw ? ".raw" : ""}+json`, "x-github-api-version": "2022-11-28", "user-agent": "luchit-slot-done" } });
  if (!r.ok) throw new Error(`${path.split("?")[0]}: ${r.status}`);
  return raw ? r.text() : r.json();
}

// SLOT_SAME -> the list of paths. "pull_request" reads it from the workflow's own text; a list this cannot read throws (= the bot runs)
export function pathsOf(spec, wfText = "") {
  let list = String(spec).trim().split(/\s+/).filter(Boolean);
  if (list.length === 1 && list[0] === "pull_request") {
    const on = (/^on:[ \t]*\n((?:[ \t]+.*\n|\n)+)/m.exec(wfText) || [])[1] || "", pr = (/^  pull_request:[ \t]*\n((?:    .*\n)+)/m.exec(on) || [])[1] || "";
    const line = (/^    paths:[ \t]*(\[.*\])[ \t]*(?:#.*)?$/m.exec(pr) || [])[1];
    if (!line) throw new Error("no one-line paths list under on.pull_request");
    list = JSON.parse(line);
  }
  if (!list.length || list.some(p => typeof p !== "string" || /[*?![\]]/.test(p.replace(/\/\*\*$/, "")))) throw new Error("a path pattern it does not know");
  return list;
}
const under = (paths, f) => paths.some(p => (p.endsWith("/**") ? f.startsWith(p.slice(0, -2)) : f === p));
// the files of a commit under the paths, one "path blob" line each: equal text = equal code
async function filesAt(sha, paths, env) {
  const t = await api(`git/trees/${sha}?recursive=1`, env);
  if (t.truncated) throw new Error("GitHub cut the list of files");
  const l = t.tree.filter(x => x.type === "blob" && under(paths, x.path)).map(x => `${x.path} ${x.sha}`).sort();
  if (!l.length) throw new Error("no file matches the list");
  return l.join("\n");
}
export async function sameCode(a, b, paths, env) {
  if (!a || !b) throw new Error("no commit to compare");
  return a === b || await filesAt(a, paths, env) === await filesAt(b, paths, env);
}
const wfText = (wf, sha, env) => api(`contents/.github/workflows/${wf}?ref=${sha}`, env, true);

// the run that passed on the same code in the 30 hours before run id, or null: a failure right after it is more likely the test phone or
// the network than the page, so failure-alert.yml runs it once more before it tells anyone (product 22.12.2026)
export async function passedSame(wf, id, env) {
  const me = await api(`actions/runs/${id}`, env), t = Date.parse(me.created_at), since = new Date(t - 30 * 36e5).toISOString().replace(/\.\d{3}Z$/, "Z");
  const list = await api(`actions/workflows/${wf}/runs?branch=main&status=success&per_page=20&created=${encodeURIComponent(">=" + since)}`, env);
  const paths = pathsOf("pull_request", await wfText(wf, me.head_sha, env));
  for (const r of (list.workflow_runs || []).filter(r => r.id !== me.id && r.conclusion === "success" && r.event !== "pull_request" && Date.parse(r.created_at) < t))
    if (await sameCode(r.head_sha, me.head_sha, paths, env)) return r;
  return null;
}

export async function main(env = process.env, now = Date.now()) {
  const out = v => { if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `done=${v}\n`); return v; };
  const line = String(env.SLOT || "").trim();
  if (!line) { console.log("not a slot run (started by hand): it runs"); return out(0); }
  try {
    const slotT = lastFire(line, now);
    if (!slotT) { console.log(`"${line}": no slot in the last 40 days: it runs`); return out(0); }
    const wf = String(env.GITHUB_WORKFLOW_REF || "").replace(/@.*$/, "").split("/").pop();
    const me = await api(`actions/runs/${env.GITHUB_RUN_ID}`, env), branch = me.head_branch || "main";   // main, or the branch a change is tried on
    const since = new Date(slotT).toISOString().replace(/\.\d{3}Z$/, "Z");
    const list = (await api(`actions/workflows/${wf}/runs?branch=${encodeURIComponent(branch)}&per_page=50&created=${encodeURIComponent(">=" + since)}`, env)).workflow_runs || [];
    const same = String(env.SLOT_SAME || "").trim(), e = earlier(same ? list.filter(r => r.conclusion === "success") : list, me, line, slotT, !!same);
    if (!e) { console.log(`slot ${since} (${line}): the first ${same ? "good " : ""}run of it, it runs`); return out(0); }
    const who = `run ${e.id} (${e.event === "schedule" ? "GitHub's schedule" : "started by the backup clock"}, ${e.created_at})`;
    if (same) {
      const bad = list.find(r => r.id !== me.id && FAILED.has(r.conclusion) && Date.parse(r.created_at) >= Date.parse(e.created_at) && Date.parse(r.created_at) <= Date.parse(me.created_at));
      if (bad) { console.log(`slot ${since} (${line}): ${who} passed, but run ${bad.id} failed after it: it runs`); return out(0); }
      const paths = pathsOf(same, same === "pull_request" ? await wfText(wf, me.head_sha, env) : "");
      if (!await sameCode(e.head_sha, me.head_sha, paths, env)) { console.log(`slot ${since} (${line}): the code changed since ${who}: it runs`); return out(0); }
    }
    console.log(`slot ${since} (${line}): ${who} ${same ? "passed on the same code" : "already has it"}, so this one does nothing`);
    return out(1);
  } catch (err) {
    console.log(`::warning title=Slot check::${String(err?.message || err).slice(0, 120)}: it runs`);
    return out(0);
  }
}

async function selftest() {
  let n = 0;
  const ok = (c, m) => { if (!c) { console.error("FAIL " + m); process.exit(1); } n++; };
  const T = s => Date.parse(s), S = (c, t) => { const v = lastFire(c, T(t)); return v ? new Date(v).toISOString().slice(0, 16) : 0; };
  ok(S("20 6 * * 0", "2026-11-08T09:00:00Z") === "2026-11-08T06:20" && S("20 6 * * 0", "2026-11-08T06:19:00Z") === "2026-11-01T06:20", "a weekly line: today's slot, or last week's before it");
  ok(S("7 8 6 * *", "2026-11-06T12:00:00Z") === "2026-11-06T08:07" && S("40 20 * * 3", "2026-11-05T02:00:00Z") === "2026-11-04T20:40", "monthly; a night slot seen the next morning");
  ok(S("*/5 * * * *", "2026-11-06T12:00:00Z") === 0 && S("", "2026-11-06T12:00:00Z") === 0, "an unsupported or empty line has no slot");
  // the same answers as the backup clock's clockSlot
  try { // optional: a sparse checkout of this script alone has no worker
    const src = fs.readFileSync(new URL("../../worker/uptime/worker.js", import.meta.url), "utf8"); // try: the selftest only
    const { clockSlot } = await import("data:text/javascript," + encodeURIComponent(src));
    const cases = [["20 6 * * 0", "2026-11-08T09:00:00Z"], ["7 8 6 * *", "2026-11-06T12:00:00Z"], ["17 5 1-3 * *", "2026-11-04T00:00:00Z"], ["17 1 * * 7", "2026-11-03T12:00:00Z"], ["0 6 1 * 1", "2026-11-03T12:00:00Z"], ["12,42 * * * *", "2026-11-03T12:50:00Z"], ["*/10 * * * *", "2026-11-03T12:00:00Z"]];
    ok(cases.every(([c, t]) => clockSlot(c, T(t)) === lastFire(c, T(t))), "the same slots as luchit-uptime's clockSlot");
  } catch (e) { if (e.code !== "ENOENT") throw e; console.log("worker/uptime/worker.js not here: the comparison is skipped"); }
  const L = "20 6 * * 0", slot = T("2026-11-08T06:20:00Z"), me = { id: 30, created_at: "2026-11-08T14:05:00Z" };
  const run = (id, at, o = {}) => ({ id, created_at: at, event: "schedule", conclusion: "success", display_title: `Weekly analytics report (${L})`, ...o });
  ok(earlier([run(30, me.created_at), run(20, "2026-11-08T07:20:00Z", { event: "workflow_dispatch" })], me, L, slot)?.id === 20, "GitHub's late run finds the clock's start");
  ok(earlier([run(30, me.created_at), run(20, "2026-11-08T07:20:00Z", { event: "workflow_dispatch", conclusion: null })], me, L, slot)?.id === 20, "running counts");
  ok(earlier([run(31, "2026-11-08T15:00:00Z"), run(30, me.created_at)], me, L, slot) === null, "the clock's start after GitHub's: the later one is not 'earlier'");
  ok(earlier([run(29, me.created_at), run(30, me.created_at)], me, L, slot)?.id === 29 && earlier([run(29, me.created_at), run(30, me.created_at)], { id: 29, created_at: me.created_at }, L, slot) === null, "both in the same second: the lower id goes first");
  ok(earlier([run(20, "2026-11-08T07:20:00Z", { conclusion: "failure" }), run(21, "2026-11-08T08:20:00Z", { conclusion: "cancelled" })], me, L, slot) === null, "a failed or cancelled one does not count: this one retries");
  ok(earlier([run(20, "2026-11-08T07:20:00Z", { display_title: "Weekly analytics report" }), run(21, "2026-11-08T07:30:00Z", { display_title: "Weekly analytics report (20 5 * * 0)" })], me, L, slot) === null, "a run by hand without the line, or of the other line, does not count");
  ok(earlier([run(19, "2026-11-01T06:30:00Z")], me, L, slot) === null, "last week's run does not count");
  // main(): no SLOT, the API (mocked), an error
  const real = globalThis.fetch, outF = `${process.env.TMPDIR || "/tmp"}/slot-done-${process.pid}.txt`;
  const env = { GITHUB_TOKEN: "t", GITHUB_REPOSITORY: "o/r", GITHUB_RUN_ID: "30", GITHUB_WORKFLOW_REF: "o/r/.github/workflows/weekly-analytics.yml@refs/heads/main", GITHUB_OUTPUT: outF, SLOT: L };
  let urls = [];
  globalThis.fetch = async u => { urls.push(String(u)); return new Response(JSON.stringify(/runs\/30$/.test(u) ? me : { workflow_runs: [run(30, me.created_at), run(20, "2026-11-08T07:20:00Z", { event: "workflow_dispatch" })] })); };
  ok(await main(env, T("2026-11-08T14:06:00Z")) === 1 && fs.readFileSync(outF, "utf8") === "done=1\n", "done=1 when the slot was run");
  ok(urls[1].includes("workflows/weekly-analytics.yml/runs?branch=main&per_page=50&created=%3E%3D2026-11-08T06%3A20%3A00Z"), "reads this workflow's runs since the slot " + urls[1]);
  globalThis.fetch = async () => new Response("{}", { status: 502 });
  ok(await main(env, T("2026-11-08T14:06:00Z")) === 0, "an API error: done=0, it runs");
  ok(await main({ ...env, SLOT: "" }) === 0, "no SLOT: done=0");
  // SLOT_SAME: the same code as in the earlier run
  ok(earlier([run(21, "2026-11-08T09:00:00Z"), run(20, "2026-11-08T07:20:00Z")], me, L, slot)?.id === 20 && earlier([run(21, "2026-11-08T09:00:00Z"), run(20, "2026-11-08T07:20:00Z")], me, L, slot, true)?.id === 21, "the first of the slot, or the newest");
  const wf = paths => `name: X\non:\n  push:\n    branches: [next]\n    paths: ["other.txt"]\n  pull_request:\n    paths: ${paths}   # why\n  schedule:\n    - cron: "${L}"\npermissions:\n  contents: read\n`;
  ok(pathsOf("a.html\n  b/c.mjs  d/**").join() === "a.html,b/c.mjs,d/**" && pathsOf("pull_request", wf('["a.html", "d/**"]')).join() === "a.html,d/**", "a list, or the workflow's own pull_request paths (never the push ones)");
  const throws = f => { try { f(); return false; } catch { return true; } };
  ok(throws(() => pathsOf("a/*.mjs")) && throws(() => pathsOf("!a.html")) && throws(() => pathsOf("a/**/b.mjs")) && throws(() => pathsOf("  ")) && throws(() => pathsOf("pull_request", wf('["a?.mjs"]'))) && throws(() => pathsOf("pull_request", "on:\n  push:\n    paths: [\"a\"]\n")), "a pattern or a file it cannot read throws");
  const T1 = { "a.html": "1", "d/x": "2", "z": "3" }, T2 = { ...T1, z: "9" }, T3 = { ...T1, "d/x": "9" }, T4 = { ...T1, "d/new": "1" }, trees = { s1: T1, s2: T2, s3: T3, s4: T4 };
  const git = (runs, me2, o = {}) => async u => { u = String(u); urls.push(u); const m = /git\/trees\/(\w+)/.exec(u);
    if (m) return new Response(JSON.stringify({ truncated: !!o.cut, tree: Object.entries(trees[m[1]] || {}).map(([path, sha]) => ({ path, sha, type: "blob" })) }), { status: trees[m[1]] ? 200 : 404 });
    if (/contents\//.test(u)) return new Response(wf('["a.html", "d/**"]'));
    return new Response(JSON.stringify(/runs\/\d+$/.test(u) ? me2 : { workflow_runs: runs })); };
  const mine = { ...me, head_sha: "s1", head_branch: "main" }, first = (sha, o = {}) => run(20, "2026-11-08T07:20:00Z", { event: "workflow_dispatch", head_sha: sha, ...o }), now = T("2026-11-08T14:06:00Z");
  const same = async (runs, spec = "a.html d/**", o = {}, me2 = mine) => { urls = []; globalThis.fetch = git([me2, ...runs], me2, o); return main({ ...env, SLOT_SAME: spec }, now); };
  ok(await same([first("s1")]) === 1 && !urls.some(u => u.includes("git/trees")) && await same([first("s2")]) === 1, "the same commit (no tree read), or another commit with the same files: it does nothing");
  ok(await same([first("s3")]) === 0 && await same([first("s4")]) === 0, "a listed file changed, or a new one under a listed folder: it runs");
  ok(await same([first("s2")], "pull_request") === 1 && urls.some(u => u.includes("contents/.github/workflows/weekly-analytics.yml?ref=s1")) && await same([first("s3")], "pull_request") === 0, "the list from the workflow at this run's commit");
  ok(await same([first("s1"), run(25, "2026-11-08T10:00:00Z", { event: "workflow_dispatch", conclusion: "failure", display_title: "Weekly analytics report", head_sha: "s1" })]) === 0, "a run failed after the good one: it runs");
  ok(await same([first("s1", { conclusion: null })]) === 0 && await same([first("s1", { conclusion: "failure" })]) === 0, "the earlier one still runs, or failed: it runs");
  ok(await same([first("s3"), run(25, "2026-11-08T10:00:00Z", { event: "workflow_dispatch", head_sha: "s2" })]) === 1, "a run by hand after the change has checked the new code");
  ok(await same([first("s2")], "nothing.here") === 0 && await same([first("s2")], "a.html d/**", { cut: true }) === 0 && await same([first("gone")]) === 0 && await same([first("s2")], "a.*") === 0, "no such file, a cut list, a missing commit, an unknown pattern: it runs");
  ok(await same([first("s2")], "a.html", {}, { ...mine, head_branch: "try/this" }) === 1 && urls.some(u => u.includes("runs?branch=try%2Fthis&")), "on a branch: that branch's runs");
  // passed: a green run on the same code in the 30 hours before
  const red = { ...mine, conclusion: "failure" }, pass = async (runs, o) => { urls = []; globalThis.fetch = git(runs, red, o); return (await passedSame("app-guardian.yml", 30, env))?.id || 0; };
  ok(await pass([first("s2")]) === 20 && urls.some(u => u.includes("workflows/app-guardian.yml/runs?branch=main&status=success&per_page=20&created=%3E%3D2026-11-07T08%3A05%3A00Z")), "a green run on the same files");
  ok(await pass([first("s3")]) === 0 && await pass([]) === 0 && await pass([run(31, "2026-11-08T15:00:00Z", { head_sha: "s1" }), first("s1", { event: "pull_request" })]) === 0, "none on this code, or only a later one or a pull request's");
  globalThis.fetch = real; fs.rmSync(outF, { force: true });
  // the repo's own lists: each one can be read and every file in it is here (a renamed script would leave its list blind to it)
  const at = f => new URL("../../" + f, import.meta.url); let lists = 0;
  if (fs.existsSync(at("worker/uptime/worker.js"))) {
    for (const f of fs.readdirSync(at(".github/workflows/"))) {
      const y = fs.readFileSync(at(`.github/workflows/${f}`), "utf8");
      for (const [, v] of y.matchAll(/^\s+SLOT_SAME: "?([^"#\n]+?)"?[ \t]*(?:#.*)?$/gm)) {
        const gone = pathsOf(v, y).filter(x => !fs.existsSync(at(x.replace(/\*\*$/, "")))); lists++;
        ok(!gone.length, `${f}: SLOT_SAME names a file that is not here: ${gone}`);
      }
    }
    ok(lists >= 5, "the workflows' lists were read: " + lists);
  }
  console.log(`slot-done selftest ok (${n} checks)`);
}

if (process.argv[1] && process.argv[1].endsWith("slot-done.mjs")) {
  if (process.argv[2] === "selftest") await selftest();
  else if (process.argv[2] === "passed") {
    try { const r = await passedSame(process.argv[3], process.argv[4], process.env); if (r) console.log(r.id); }
    catch (e) { console.error(`passed: ${String(e?.message || e).slice(0, 120)}`); process.exitCode = 1; }
  }
  else await main();
}
