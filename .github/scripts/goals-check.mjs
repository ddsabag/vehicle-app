// The live goals engine's selftest and backtest (/live, CEO spec 5.11.2026). The engine is a block of worker/live/worker.js (one file: the
// Workers deploy uploads it without bundling), between "==== live goals engine (begin) ====" and "(end)"; this reads that block and runs it.
//   node .github/scripts/goals-check.mjs selftest            rules on made-up weeks (no real numbers), exit 1 on a failure
//   node .github/scripts/goals-check.mjs backtest <rows.json> [today]   runs the real weeks through the rules and prints what they would set
//     (rows.json: { "YYYY-MM-DD" (a Sunday): { metric: { v } | { x, n } | ... } }, private: never in the repository or a public log)
import fs from "node:fs";
const SRC = process.env.W_JS || new URL("../../worker/live/worker.js", import.meta.url);
export function engine(src = fs.readFileSync(SRC, "utf8")) {
  const m = /\/\/ ==== live goals engine \(begin\) ====[\s\S]*?\/\/ ==== live goals engine \(end\) ====/.exec(src);
  if (!m) throw new Error("the live goals block is missing from worker.js");
  return new Function(m[0] + "\nreturn { G_START, G_LAUNCH, G_REC, G_BY, G_PLAN, G_RE, G_GATEL, gTick, gView, gRate, gTarget, gWilson, gPois, gSun, gAdd, gMed };")();
}
// L: the engine as it runs (one road line for the car checks, the other numbers of the path watched without a goal). E: the same block with
// those two marks taken off its records, so that the rules for a monthly goal (anchor, floor, cap, proposal, band), which stay in the engine
// for a record that is given a goal again, keep being checked on the made-up weeks they were written for.
const L = engine(), E = engine(fs.readFileSync(SRC, "utf8").replace(/ road: "checks",/g, "").replace(/ watch: 1,/g, ""));
let fails = 0;
const ok = (c, what) => { if (!c) { fails++; console.log("FAIL", what); } };
const near = (a, b, tol = .01) => a != null && b != null && Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
function selftest() {
  const { gView, gRate, gSun, gAdd } = E;
  // the rules of the engine itself, without the one-time re-anchors (G_RE), which have their own checks below
  const gTick = (p, r, t, a, m, u) => E.gTick(p, r, t, a, m, u, []);
  ok(gSun("2026-11-05") === "2026-11-01" && gSun("2026-11-08") === "2026-11-08", "weeks start on Sunday");
  // the plan's slope: about 5% a week until March, about 4% after (base band of the car checks)
  const r1 = gRate("weekly_checks", "base", "2026-11-14"), r2 = gRate("weekly_checks", "base", "2027-05-01");
  ok(r1 > 1.04 && r1 < 1.055, "checks slope until March ~4.6%: " + r1);
  ok(r2 > 1.03 && r2 < 1.045, "checks slope after March ~3.7%: " + r2);
  ok(gRate("weekly_checks", "opt", "2026-11-14") > r1, "the high band is steeper");
  // made-up weeks (not our numbers): 3 weeks of checks before the start, the anchor is their median
  const W = (o, w) => ({ [w]: o });
  let rows = { ...W({ checks: { v: 1000 }, installs: { v: 100 }, d1: { x: 20, n: 200 }, save1: { x: 40, n: 200 }, share: { x: 10, n: 1000 }, fail: { x: 10, n: 1000 } }, "2026-10-18"),
    ...W({ checks: { v: 800 }, installs: { v: 80 }, d1: { x: 30, n: 200 }, save1: { x: 50, n: 200 }, share: { x: 5, n: 800 }, fail: { x: 8, n: 800 } }, "2026-10-25"),
    ...W({ checks: { v: 900 }, installs: { v: 90 }, d1: { x: 10, n: 50 }, save1: { x: 45, n: 180 }, share: { x: 9, n: 900 }, fail: { x: 30, n: 900 } }, "2026-11-01") };
  let st = gTick(null, rows, "2026-11-08", {}, "live");
  let g = st.g.checks;
  ok(g.a === 900 && g.aw === "2026-11-01" && g.b === "base", "first anchor = median of 3 weeks, base band: " + g.a);
  const t1 = E.gTarget(g, E.G_BY.checks, "2026-11-08");
  ok(near(t1, 900 * gRate("weekly_checks", "base", "2026-11-14")), "week 8.11 target = anchor x one week of the plan's slope: " + t1);
  ok(st.g.checks.j["2026-11-01"][2] === "cal", "the week before the start has no target");
  // d1 is lagged: on 8.11 its anchor uses weeks up to 25.10; current = pooled 2 weeks = 50/400 = 12.5%; target = 12.5 + (22.5-12.5)/4 = 15
  ok(near(st.g.d1.T, 15), "ratio target = current + a quarter of the gap: " + st.g.d1.T);
  // save1: best held + 1 point. Pooled 3 weeks = 135/580 = 23.28% -> 24.28
  ok(near(st.g.save1.T, 100 * 135 / 580 + 1), "no outside bar: best held + 1 point: " + st.g.save1.T);
  // fail: 30/900 = 3.33% > 3, interval low (Wilson) about 2.5 <= 3 -> amber, not red
  ok(st.g.fail.j["2026-11-01"][2] === "warn", "a health bar crossed inside the noise is amber: " + JSON.stringify(st.g.fail.j["2026-11-01"]));
  // the next weeks: on target, then below
  rows = { "2026-11-08": { checks: { v: 950 }, installs: { v: 95 } }, "2026-11-15": { checks: { v: 700 }, installs: { v: 60 } } };
  st = gTick(st, rows, "2026-11-22", {}, "live");
  ok(st.g.checks.j["2026-11-08"][2] === "ok", "950 vs ~941 is green: " + JSON.stringify(st.g.checks.j["2026-11-08"]));
  ok(st.g.checks.j["2026-11-15"][2] === "bad", "700 vs ~985 is red");
  ok(st.g.checks.a === 900, "a bad week mid-month does not move the anchor");
  // December's first Sunday (6.12): weeks 8.11-29.11 low -> the median is under 90% of the anchor: the goal stays at 90% and a proposal waits
  rows = { "2026-11-22": { checks: { v: 600 } }, "2026-11-29": { checks: { v: 650 } } };
  st = gTick(st, rows, "2026-12-06", {}, "live");
  g = st.g.checks;
  ok(g.a === 810 && g.ps === "2026-12-06", "floor: the new anchor is 90% of the old one: " + g.a);
  const p = st.props.find(x => x.k === "checks" && x.st === "open");
  ok(p && p.to === 675 && p.id === "goal-checks-20261206", "a proposal to lower to the median waits: " + JSON.stringify(p));
  ok(gView(st, "2026-12-07").props.some(x => x.id === p.id), "the page sees the open proposal");
  // Dudu approves: the anchor drops to the proposed value, logged
  st = gTick(st, {}, "2026-12-07", { [p.id]: { c: "מאשר" } }, "live");
  ok(st.g.checks.a === 675 && st.props[0].st === "yes" && st.log.some(l => l.kind === "approved"), "approved lower goal applies and is logged");
  // a ceiling: a jump of more than x1.5 in a month is capped
  let s2 = gTick(null, { "2026-10-18": { checks: { v: 100 } }, "2026-10-25": { checks: { v: 100 } }, "2026-11-01": { checks: { v: 100 } } }, "2026-11-08", {}, "live");
  s2 = gTick(s2, { "2026-11-08": { checks: { v: 400 } }, "2026-11-15": { checks: { v: 400 } }, "2026-11-22": { checks: { v: 400 } }, "2026-11-29": { checks: { v: 400 } } }, "2026-12-06", {}, "live");
  ok(s2.g.checks.a === 150, "cap: the anchor rises at most x1.5 in a month: " + s2.g.checks.a);
  ok(s2.g.checks.nb === undefined && s2.g.checks.b === "opt", "4 green weeks raised the band at the new month: " + s2.g.checks.b);
  // the kill switch: fixed mode freezes the growth target and stops new anchors
  let s3 = gTick(s2, {}, "2026-12-08", {}, "fixed");
  const fz = s3.g.checks.flat;
  s3 = gTick(s3, { "2026-12-06": { checks: { v: 200 } } }, "2027-01-03", {}, "fixed");
  ok(fz != null && s3.g.checks.flat === fz && s3.g.checks.ps === "2026-12-06", "fixed: the target stays and January sets no new anchor");
  ok(s3.log.some(l => l.kind === "mode"), "the switch is logged");
  // small samples: a ratio from fewer than 100 events is pooled over 4 weeks and says early under 30
  let s4 = gTick(null, { "2026-10-18": { save1: { x: 2, n: 10 } }, "2026-10-25": { save1: { x: 3, n: 10 } }, "2026-11-01": { save1: { x: 1, n: 5 } } }, "2026-11-08", {}, "live");
  ok(s4.g.save1.j["2026-11-01"][2] === "early", "25 installs pooled: too early to judge");
  // a health line is a standard: 10 calm weeks do not move it
  let s5 = null, rr = {};
  for (let i = 0; i < 10; i++) rr[gAdd("2026-10-25", 7 * i)] = { fail: { x: 5, n: 1000 } };
  s5 = gTick(null, rr, gAdd("2026-10-25", 7 * 10), {}, "live");
  ok(s5.g.fail.warn === undefined && !s5.log.some(l => l.kind === "tight") && gView(s5, gAdd("2026-10-25", 70)).items.find(i => i.k === "fail").now === 2, "10 weeks at 0.5% leave the warning line on the standard");
  // the view has the 8 judged goals and no business number in the log text of a made-up run beyond what was given
  const V = gView(s5, gAdd("2026-10-25", 70));
  ok(V.items.filter(i => i.lens).length === 8, "8 goals judged on the CEO lens");
  ok(V.items.every(i => i.name && i.owner && i.src), "every goal says what it is, who owns it and where its bar comes from");
  ok(s5.log.every(l => !/\d{3,}/.test(String(l.txt || ""))), "the log text carries no business number (the run counted 1000 a week; no number of 3 digits or more in the text)");
  reanchor();
  live();
  console.log(fails ? fails + " failed" : "selftest ok");
  if (fails) process.exit(1);
}
// the one-time re-anchor of 19.11 (Dudu via the CEO thread), on made-up weeks: the anchor moves to the week 8-14.11, 5% a week until 31.3,
// once; a big week 15-21.11 makes the checks anchor the mean of the two; open proposals to lower close; the ratings count and the gate lines
function reanchor() {
  const { gTick, gView, gTarget, G_BY, G_RE, gAdd } = E, R = G_RE[0];
  ok(R && R.w === "2026-11-08" && R.rate === 1.05 && R.two.w === "2026-11-15", "the 19.11 re-anchor: week 8.11, 5% a week, the 15.11 check");
  const none = [], base = { "2026-10-18": { checks: { v: 3000 }, installs: { v: 500 } }, "2026-10-25": { checks: { v: 2000 }, installs: { v: 300 } }, "2026-11-01": { checks: { v: 1500 }, installs: { v: 120 } } };
  let st = gTick(null, base, "2026-11-08", {}, "live", undefined, none);
  st = gTick(st, { "2026-11-08": { checks: { v: 1000 }, installs: { v: 70 } } }, "2026-11-15", {}, "live", undefined, none);
  ok(st.g.checks.a === 2000 && st.last === "2026-11-15", "before: the anchor is the launch weeks' median: " + st.g.checks.a);
  st.props.unshift({ id: "goal-checks-20261115", k: "checks", at: "2026-11-15", from: 2000, to: 1000, why: "x", st: "open" });
  // the release lands on a Thursday: the re-anchor applies at once, without a new Sunday
  let a = gTick(st, {}, "2026-11-19", {}, "live", "2026-11-15");
  let g = a.g.checks, gi = a.g.installs;
  ok(g.a === 1000 && g.aw === "2026-11-08" && g.rate === 1.05 && gi.a === 70 && gi.aw === "2026-11-08", "the anchor is the week 8.11, for checks and installs: " + g.a + " " + gi.a);
  ok(Math.abs(gTarget(g, G_BY.checks, "2026-11-22") - 1000 * 1.05 * 1.05) < .01 && Math.abs(gTarget(g, G_BY.checks, "2027-03-28") - 1000 * 1.05 ** 20) < .1, "5% a week: 22.11 = a x 1.05^2, 28.3 = a x 1.05^20");
  ok(gTarget(g, G_BY.checks, "2027-05-02") / gTarget(g, G_BY.checks, "2027-04-25") < 1.045, "a goal with no road goes back to the slope of the plan after 31.3");
  ok(a.props[0].st === "re" && a.re[R.id] === "2026-11-19" && a.log.filter(l => l.kind === "re").length === 2, "the open proposal closes; logged once per goal");
  const V = gView(a, "2026-11-19"), vc = V.items.find(i => i.k === "checks");
  ok(vc.fix === 1 && vc.rate === 5 && vc.now === 1050 && V.gl.checks.go === 3000 && V.gl.checks.turn === 1700, "the page: 5% fixed, this week's target, the gate lines: " + JSON.stringify([vc.fix, vc.rate, vc.now]));
  a = gTick(a, {}, "2026-11-20", {}, "live", "2026-11-15");
  ok(a.g.checks.a === 1000 && a.log.filter(l => l.kind === "re").length === 2, "applied once only");
  // Sunday 22.11, a normal week 15.11: judged on the new target, the anchor stays
  let b = gTick(a, { "2026-11-15": { checks: { v: 1100 }, installs: { v: 80 } } }, "2026-11-22", {}, "live");
  ok(b.g.checks.j["2026-11-15"][1] === 1050 && b.g.checks.j["2026-11-15"][2] === "ok", "15.11 judged against a x 1.05: " + JSON.stringify(b.g.checks.j["2026-11-15"]));
  ok(b.g.checks.a === 1000 && b.g.checks.aw === "2026-11-08" && b.re[R.id + ":two"] === "2026-11-22", "under the line: the anchor stays on 8.11");
  // a big week 15.11 (above the line): the checks anchor is the mean of the two weeks, anchored on 15.11; installs stay
  let c = gTick(a, { "2026-11-15": { checks: { v: 1600 }, installs: { v: 90 } } }, "2026-11-22", {}, "live");
  ok(c.g.checks.a === 1300 && c.g.checks.aw === "2026-11-15" && c.g.installs.a === 70, "above the line: mean of the two weeks: " + c.g.checks.a);
  ok(Math.abs(gTarget(c.g.checks, G_BY.checks, "2026-11-22") - 1300 * 1.05) < .01, "the next week's target = the mean x 1.05");
  // December: the monthly anchor comes back (median of 4 weeks, 90% floor) and the 5% slope holds; a late release skips the re-anchor
  let d = gTick(b, { "2026-11-22": { checks: { v: 900 } }, "2026-11-29": { checks: { v: 950 } } }, "2026-12-06", {}, "live");
  ok(d.g.checks.a === 975 && d.g.checks.rate === 1.05 && d.g.checks.aw === "2026-11-29", "6.12: the monthly median anchor is back, still 5% a week: " + d.g.checks.a);
  let d2 = gTick(b, { "2026-11-22": { checks: { v: 500 } }, "2026-11-29": { checks: { v: 500 } } }, "2026-12-06", {}, "live");
  ok(d2.g.checks.a === 900 && d2.props.some(p => p.k === "checks" && p.st === "open"), "6.12, low weeks: the floor is 90% of the re-anchor and a proposal waits: " + d2.g.checks.a);
  let e = gTick(null, base, "2026-11-08", {}, "live", undefined, none);
  e = gTick(e, { "2026-11-08": { checks: { v: 1000 } }, "2026-11-15": { checks: { v: 1000 } }, "2026-11-22": { checks: { v: 1000 } }, "2026-11-29": { checks: { v: 1000 } } }, "2026-12-06", {}, "live", undefined, none);
  e = gTick(e, {}, "2026-12-08", {}, "live", "2026-12-06");
  ok(/^skip/.test(e.re[R.id]) && !e.g.checks.rate, "after 5.12 the re-anchor is skipped: " + e.re[R.id]);
  // fixed mode: the frozen target is recomputed from the new anchor
  let f = gTick(st, {}, "2026-11-16", {}, "fixed", "2026-11-15", none);
  f = gTick(f, {}, "2026-11-19", {}, "fixed", "2026-11-15");
  ok(f.g.checks.flat === 1050, "fixed mode: the frozen target follows the re-anchor: " + f.g.checks.flat);
  // the ratings: 4.5 and more, and 60 by 31.3 on a straight line from the launch (about 12 by 21.11)
  const rt = (v, c) => gTick(a, { "2026-11-15": { rating: { v, c } } }, "2026-11-22", {}, "live").g.rating;
  ok(rt(4.7, 5).j["2026-11-15"][2] === "warn" && rt(4.7, 5).pace === 12, "a good level behind the count line is amber");
  ok(rt(4.7, 20).j["2026-11-15"][2] === "ok" && rt(4.3, 20).j["2026-11-15"][2] === "bad", "on the line green; under 4.5 red");
  ok(gView(a, "2026-11-19").items.find(i => i.k === "share").dep, "share says it depends on a product change");
}
// the engine as it runs (Dudu 1.12.2026: a goal only where a decision hangs on it), on made-up weeks: the car checks follow the road to the
// gate's go-on line, redrawn each month from the level of the last weeks with no floor and no proposal; installs, Google clicks, the day-1
// return, the save on install day and the shares are kept with their interval and never judged; what an old goal left behind is dropped once
function live() {
  const { gView, gTarget, G_BY, G_GATEL, gAdd } = L, gTick = (p, r, t, a, m, u) => L.gTick(p, r, t, a, m, u, []), go = G_GATEL.checks.go;
  const wk = (c, i, x) => ({ checks: { v: c }, installs: { v: i }, google: { v: 30 }, d1: { x, n: 200 }, save1: { x: 40, n: 200 }, share: { x: 9, n: 900 }, fail: { x: 10, n: 1000 } });
  let st = gTick(null, { "2026-10-18": wk(1000, 100, 20), "2026-10-25": wk(800, 80, 30), "2026-11-01": wk(900, 90, 25) }, "2026-11-08", {}, "live");
  let g = st.g.checks;
  ok(g.a === 900 && g.aw === "2026-11-01" && g.until === "2027-03-21" && near(g.rate, Math.pow(go / 900, 1 / 20), 1e-9), "the road starts at the median of the weeks and asks for the growth that reaches the gate line: " + g.rate);
  ok(near(gTarget(g, G_BY.checks, "2027-03-21"), go, 1e-6) && near(gTarget(g, G_BY.checks, "2026-11-08"), 900 * g.rate, 1e-9), "the line reaches the go-on line in the week the gate reads, 21-27.3");
  for (const k of ["installs", "google", "d1", "save1", "share"]) ok(st.g[k].a == null && st.g[k].T == null && st.g[k].ps == null, k + " gets no anchor and no target");
  ok(st.g.installs.j["2026-11-01"][2] === "ref" && st.g.installs.j["2026-11-01"][1] == null && st.g.installs.j["2026-11-01"][3] > 0, "a watched count keeps its value and its interval, with no target: " + JSON.stringify(st.g.installs.j["2026-11-01"]));
  ok(st.g.d1.j["2026-10-25"][2] === "ref" && st.g.d1.j["2026-10-25"][1] == null && st.g.share.j["2026-11-01"][2] === "ref", "a watched share reads neutral");
  ok(st.g.fail.j["2026-11-01"][2] === "ok" && st.g.fail.j["2026-11-01"][1] === 2, "a standard is still judged");
  // two weeks on: one above the line, one far under it; no red mark and no learning for the watched ones
  st = gTick(st, { "2026-11-08": wk(1000, 40, 25), "2026-11-15": wk(600, 30, 25) }, "2026-11-22", {}, "live");
  ok(st.g.checks.j["2026-11-08"][2] === "ok" && st.g.checks.j["2026-11-15"][2] === "bad" && st.g.installs.j["2026-11-15"][2] === "ref", "the road is judged every week; installs are not");
  // December: two more low weeks. The road is redrawn from the median, with no floor and no proposal, and asks for more each week
  const r0 = st.g.checks.rate;
  st = gTick(st, { "2026-11-22": wk(600, 30, 25), "2026-11-29": wk(650, 30, 25) }, "2026-12-06", {}, "live");
  g = st.g.checks;
  ok(g.a === 625 && g.aw === "2026-11-29" && g.ps === "2026-12-06" && g.rate > r0 && near(g.rate, Math.pow(go / 625, 1 / 16), 1e-9), "6.12: the road starts again at the median, steeper: " + g.a + " " + g.rate);
  ok(!st.props.length && near(gTarget(g, G_BY.checks, "2027-03-21"), go, 1e-6), "no proposal to lower: the gate does not move");
  ok(!st.g.installs.red && !st.log.some(l => l.k === "installs"), "a watched number is never told it is red");
  let V = gView(st, "2026-12-07"), vc = V.items.find(i => i.k === "checks"), vi = V.items.find(i => i.k === "installs"), vd = V.items.find(i => i.k === "d1");
  ok(vc.road && vc.road.go === go && vc.road.weeks === 16 && near(vc.road.need, (g.rate - 1) * 100, .01) && vc.road.line === vc.road.need && vc.road.end === go && vc.now > 625 && !vc.watch, "the page: the road, the growth it asks for and the weeks left: " + JSON.stringify(vc.road));
  ok(V.gate === "2027-03-31" && V.gw === "2027-03-21" && gAdd(V.gw, 6) < V.gate && gAdd(V.gw, 13) >= V.gate, "the week the gate reads is the last whole one before its day: " + V.gw);
  ok(vi.watch === 1 && vi.now == null && vi.tgt == null && vi.s === "ref" && vi.road == null && vi.tw == null && vi.lo != null && vi.hist.every(h => h[2] == null), "the page: installs with a value and an interval, no goal: " + JSON.stringify([vi.now, vi.s]));
  ok(vd.watch === 1 && vd.T == null && vd.now == null && vd.bench === 22.5, "the page: the day-1 return with its outside figure for comparison only");
  // between months the growth asked for follows the weeks: a low week raises it before the line itself is redrawn
  st = gTick(st, { "2026-12-06": wk(500, 30, 25) }, "2026-12-13", {}, "live");
  V = gView(st, "2026-12-14"); vc = V.items.find(i => i.k === "checks");
  ok(vc.road.need > vc.road.line && st.g.checks.a === 625, "a low week: the line stays for the month, the growth asked for from here rises: " + JSON.stringify(vc.road));
  // three weeks of four under the line are told once, and only weeks the road was in force count (it was drawn on 6.12)
  ok(!st.g.checks.red && !st.log.some(l => l.kind === "red"), "weeks before the road do not count as weeks under the road");
  st = gTick(st, { "2026-12-13": wk(500, 30, 25), "2026-12-20": wk(480, 30, 25) }, "2026-12-27", {}, "live");
  ok(!st.g.checks.red, "three road weeks are not four");
  st = gTick(st, { "2026-12-27": wk(520, 30, 25) }, "2027-01-03", {}, "live");
  ok(st.g.checks.red === "2027-01-03" && st.log.filter(l => l.kind === "red").length === 1, "four road weeks, at least three under the line: told once");
  // the road ends in the week the decision reads (21-27.3). That week is still judged, on the go-on line; after it there is no line, no slope of the
  // yearly plan in its place, no new anchor in April, no mark of low weeks and no proposal, until the decision of 31.3 sets what comes next
  let en = st, vG = null; for (let w = "2027-01-03"; w <= "2027-04-04"; w = gAdd(w, 7)) { en = gTick(en, { [w]: wk(700, 30, 25) }, gAdd(w, 7), {}, "live"); if (w === "2027-03-14") vG = gView(en, "2027-03-25").items.find(i => i.k === "checks"); }
  const ge = en.g.checks, ve = gView(en, "2027-04-12"), vE = ve.items.find(i => i.k === "checks");
  ok(ge.j["2027-03-21"][1] === go && ge.j["2027-03-21"][2] === "bad" && vG.now === go && vG.road.weeks === 1 && !vG.road.over, "the week the decision reads is judged on the go-on line: " + JSON.stringify([ge.j["2027-03-21"], vG.now, vG.road]));
  ok(["2027-03-28", "2027-04-04", "2027-05-02"].every(w => gTarget(ge, G_BY.checks, w) == null) && ge.j["2027-03-28"][1] == null && ge.j["2027-03-28"][2] === "ref" && ge.j["2027-04-04"][2] === "ref", "after it no target and no verdict: " + JSON.stringify(ge.j["2027-04-04"]));
  ok(ge.ps === "2027-03-07" && !ge.red && !en.props.length, "after it no new anchor, no red mark and no proposal: " + ge.ps + " " + ge.red);
  ok(vE.road && vE.road.over === 1 && vE.road.go === go && vE.now == null && vE.rate == null && !vE.fix && vE.s === "ref", "the page after it: the go-on line, and no weekly goal: " + JSON.stringify([vE.road, vE.now, vE.rate, vE.s]));
  // the range of a count is wider than chance by the measured scatter, and the forecast says how wide its pace is
  const [pl, ph] = E.gPois(1000), [dl, dh] = E.gPois(1000, 4), F = gView(st, "2027-01-04").fc.checks;
  ok(near(1000 - dl, 2 * (1000 - pl), 1e-6) && near(dh - 1000, 2 * (ph - 1000), 1e-6) && E.gPois(3, 9)[0] === 0, "a scatter of 4 doubles the width, and a range never goes under zero");
  ok(F.lo < F.pace && F.pace < F.hi && F.xl < F.x && F.x < F.xh, "the forecast comes with the range of its pace and where both ends lead: " + JSON.stringify(F));
  // the level above the go-on line: the line is the go-on line itself
  let hi = gTick(null, { "2026-10-18": wk(go + 500, 100, 20), "2026-10-25": wk(go + 300, 80, 30), "2026-11-01": wk(go + 400, 90, 25) }, "2026-11-08", {}, "live");
  ok(hi.g.checks.a === go && hi.g.checks.rate === 1 && gTarget(hi.g.checks, G_BY.checks, "2026-11-08") === go && gView(hi, "2026-11-09").items.find(i => i.k === "checks").road.need === 0, "above the gate line the weekly line is the gate line");
  // a state the old rules left (anchors, targets, a red mark, an open proposal): the watched numbers drop them once; the car checks keep theirs until the month
  let old = E.gTick(null, { "2026-10-18": wk(1000, 100, 20), "2026-10-25": wk(800, 80, 30), "2026-11-01": wk(900, 90, 25) }, "2026-11-08", {}, "live", undefined, []);
  old.props.unshift({ id: "goal-installs-20261108", k: "installs", at: "2026-11-08", from: 90, to: 60, why: "x", st: "open" }); old.g.installs.red = "2026-11-08";
  ok(old.g.installs.a === 90 && old.g.d1.T != null && old.g.checks.a === 900 && !old.g.checks.until, "before: the old rules gave installs and the day-1 return a goal");
  let nw = gTick(old, {}, "2026-11-10", {}, "live", "2026-11-08");
  ok(nw.g.installs.a == null && !nw.g.installs.red && nw.g.d1.T == null && nw.g.save1.T == null && nw.g.share.T == null && nw.props[0].st === "re", "the goals of the watched numbers and the open proposal are dropped");
  ok(nw.log.filter(l => l.kind === "watch").length === 5 && nw.g.checks.a === 900 && nw.g.installs.j["2026-11-01"], "logged once per number; the judged weeks stay; the car checks keep their line");
  ok(gTick(nw, {}, "2026-11-11", {}, "live", "2026-11-08").log.filter(l => l.kind === "watch").length === 5, "dropped once only");
  ok(gView(nw, "2026-11-10").items.find(i => i.k === "installs").hist.every(h => h[2] == null && h[3] !== "bad" && h[3] !== "warn" && h[3] !== "ok"), "the page shows the past weeks of a watched number without the old verdicts");
  ok(st.log.length > 2 && st.log.concat(nw.log.filter(l => l.kind === "watch")).every(l => !/\d{3,}/.test(String(l.txt || ""))), "the log text of the new rules carries no business number (the road and the watched numbers)");
}
function backtest(file, today) {
  const rows = JSON.parse(fs.readFileSync(file, "utf8")), st = L.gTick(null, rows, today || L.G_START, {}, "live");
  console.log(JSON.stringify(L.gView(st, today || L.G_START), null, 1));
}
const [cmd, a, b] = process.argv.slice(2);
if (cmd === "selftest") selftest(); else if (cmd === "backtest") backtest(a, b); else if (cmd) { console.log("usage: selftest | backtest <rows.json> [today]"); process.exit(2); }
