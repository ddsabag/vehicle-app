// Tests the saved-car alert decisions in android/.../AlertRules.java (deep audit 26.11.2026, LUCHIT_ALERTS_LITE_FIX): compiles the class
// with a small Java runner and walks the cases the audit listed. Needs javac/java only (the class uses no Android and no org.json).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const SRC = path.join(ROOT, "android/app/src/main/java/com/ddsabag/pratirechev/AlertRules.java");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "alert-rules-"));
const RUN = `package com.ddsabag.pratirechev;
import java.util.*;
public class AlertRulesRun {
  static int fails = 0;
  static void ok(boolean c, String what) { System.out.println((c ? "ok   " : "FAIL ") + what); if (!c) fails++; }
  static Set<String> S(String... a) { return new HashSet<>(Arrays.asList(a)); }
  // the worker's recalls state: seen (union) and known (last answer); an unknown answer changes neither
  static Set<String> seen, known; static int alerts;
  static void recalls(String... ids) { AlertRules.Recall r = AlertRules.recalls(seen, known, Arrays.asList(ids)); if (r.unknown) return; if (r.alert) alerts++; seen = r.seen; known = new HashSet<>(); for (String i : ids) known.add(i); }
  static void reset(Set<String> s, Set<String> k) { seen = s; known = k; alerts = 0; }
  public static void main(String[] a) {
    reset(null, null); recalls("A", "B"); recalls("A"); recalls("A", "B"); ok(alerts == 0, "recalls {A,B} then {A} then {A,B}: no alert");
    reset(null, null); recalls("A"); recalls(); recalls(); recalls("A"); ok(alerts == 0, "recalls {A}, two empty answers, {A}: no alert");
    reset(null, null); recalls("A"); recalls("A", "C"); ok(alerts == 1, "recalls {A} then {A,C}: one alert");
    reset(null, null); recalls("A"); Set<String> before = new HashSet<>(seen); AlertRules.Recall u = AlertRules.recalls(seen, known, Arrays.asList("A", "")); ok(u.unknown && !u.alert && u.seen.equals(before), "a row without RECALL_ID: unknown, no alert, state unchanged");
    reset(null, S("A")); recalls("A"); ok(alerts == 0 && seen.equals(S("A")), "upgrade (recalls_ set, no recalls_seen_): no alert, seen starts from the last answer");
    reset(null, S("A")); recalls("A", "B"); ok(alerts == 1, "upgrade, then a really new recall: one alert");
    reset(null, null); recalls("A"); ok(alerts == 0, "first check of a saved car: no alert");
    AlertRules.Count c1 = AlertRules.owners(3, 2); AlertRules.Count c2 = AlertRules.owners(c1.store, 3); ok(!c1.alert && !c2.alert && c2.store == 3, "owners 3, 2, 3: no alert");
    ok(AlertRules.owners(3, 4).alert, "owners 3 then 4: alert");
    ok(!AlertRules.owners(null, 5).alert && AlertRules.owners(null, 5).store == 5, "owners first check: no alert");
    AlertRules.Count c0 = AlertRules.owners(0, 3); ok(!c0.alert && c0.store == 3 && AlertRules.owners(c0.store, 4).alert, "owners 0 then 3: the log reached the car, no alert; then 4: alert");
    AlertRules.Status s1 = AlertRules.status(true, false, false, null); ok(s1.unknown && !s1.alert, "status: the first empty answer is unknown");
    ok(AlertRules.status(true, false, true, 0L).unknown, "status: two empty answers while the register is empty: no alert");
    ok(AlertRules.status(true, false, true, 1_779_387L).unknown && AlertRules.status(true, false, true, 1_779_387L).store, "status: two empty answers while the register is still being loaded: no alert, the car is kept as active");
    ok(AlertRules.status(true, false, true, null).unknown, "status: two empty answers while the total request failed: no alert");
    AlertRules.Status s2 = AlertRules.status(true, false, true, 4_000_000L); ok(s2.alert && !s2.store, "status: two empty answers while the register is full: one alert");
    ok(!AlertRules.status(false, false, true, 1L).alert, "status: a car that was never active: no alert");
    boolean[] all = {true, true, true, true}, miss = {true, false, true, true};
    String sig0 = AlertRules.modsSig(all, new String[]{"0", "0", "0", "0"});
    ok(AlertRules.modsSig(miss, new String[]{"0", "", "0", "0"}) == null, "mods: a missing field is unknown (no alert, state unchanged)");
    ok(AlertRules.modsAlert(sig0, AlertRules.modsSig(all, new String[]{"0", "0", "1", "0"})), "mods: a real change: alert");
    ok(!AlertRules.modsAlert(null, sig0), "mods: first check: no alert");
    // the licence of a car before its first test (firstTest in index.html): months are year * 12 + month index
    int road = AlertRules.month("2026-03");
    ok(road == 2026 * 12 + 2 && AlertRules.month("2026-3") == road && AlertRules.month("2026-03-15") == road && AlertRules.month("") == -1 && AlertRules.month("2026-13") == -1 && AlertRules.month(null) == -1, "month: read from a month and from a date, -1 otherwise");
    ok(AlertRules.licence("2029-01", road + 24, road, true, false) == AlertRules.FEE && AlertRules.licence("2029-01", AlertRules.month("2028-12"), road, true, false) == AlertRules.FEE, "licence: ends before the first test's month: the fee alone");
    ok(AlertRules.licence("2029-01", AlertRules.month("2029-01"), road, true, false) == AlertRules.TEST && AlertRules.licence("2029-01", AlertRules.month("2029-03"), road, true, false) == AlertRules.TEST, "licence: ends in the first test's month or later: a test");
    ok(AlertRules.licence("", road + 12, road, true, false) == AlertRules.TEST, "licence: the page says there is no fee-only year (a taxi, a commercial car): a test");
    ok(AlertRules.licence(null, road + 12, road, true, false) == AlertRules.RULE && AlertRules.licence(null, road + 34, road, true, false) == AlertRules.TEST && AlertRules.licence(null, road + 12, road, true, true) == AlertRules.TEST && AlertRules.licence(null, road + 12, road, false, false) == AlertRules.TEST && AlertRules.licence(null, road + 12, -1, true, false) == AlertRules.TEST, "licence: not handed over yet: the rule, for a private car no company owns, up to two months before the third year ends");
    ok(AlertRules.firstTest("2029-01", AlertRules.month("2029-03"), road, -1) && AlertRules.firstTest("2029-01", AlertRules.month("2029-03"), road, road) && AlertRules.firstTest("2029-01", AlertRules.month("2029-03"), road, road + 1), "first test: the licence after the fee-only ones, no test yet, or the registration day written as one");
    ok(!AlertRules.firstTest("2029-01", AlertRules.month("2028-12"), road, -1) && !AlertRules.firstTest("2029-01", AlertRules.month("2030-02"), road, -1) && AlertRules.firstTest("2029-01", AlertRules.month("2030-01"), road, -1), "first test: not before its month, and not a year after it");
    ok(!AlertRules.firstTest("2029-01", AlertRules.month("2030-01"), road, AlertRules.month("2029-01")) && !AlertRules.firstTest("", road + 40, road, -1) && !AlertRules.firstTest(null, road + 40, road, -1), "first test: a car that has been tested, or whose first test is not known, is told of a test");
    ok(AlertRules.oldTest(2006, 2026, 2026) == AlertRules.WHOLE && AlertRules.oldTest(2007, 2026, 2026) == AlertRules.BRAKES && AlertRules.oldTest(2007, 2026, 2027) == AlertRules.WHOLE && AlertRules.oldTest(2008, 2026, 2027) == AlertRules.BRAKES, "an older car: half a year at a time from the 20th year after the year of production, by the year the licence ends in");
    ok(AlertRules.oldTest(2010, 2026, 2026) == AlertRules.BRAKES && AlertRules.oldTest(2011, 2026, 2026) == AlertRules.YOUNG && AlertRules.oldTest(2011, 2026, 2027) == AlertRules.BRAKES && AlertRules.oldTest(2012, 2026, 2027) == AlertRules.YOUNG && AlertRules.oldTest(0, 2026, 2027) == AlertRules.YOUNG, "an older car: the brakes from the 16th year, nothing before it, and nothing when the year is not known");
    ok(AlertRules.oldTest(2007, 2027, 2026) == AlertRules.WHOLE && AlertRules.oldTest(2011, 2027, 2026) == AlertRules.BRAKES, "an older car whose licence ended last year: the year it is renewed in counts");
    ok(AlertRules.inDays(0).equals("היום") && AlertRules.inDays(1).equals("מחר") && AlertRules.inDays(2).equals("בעוד יומיים") && AlertRules.inDays(5).equals("בעוד 5 ימים") && AlertRules.inDays(28).equals("בעוד 28 יום"), "inDays: today, tomorrow, in 2, 5 and 28 days, as the page says them");
    System.exit(fails == 0 ? 0 : 1);
  }
}
`;
fs.writeFileSync(path.join(dir, "AlertRulesRun.java"), RUN);
try {
  execFileSync("javac", ["-d", dir, SRC, path.join(dir, "AlertRulesRun.java")], { stdio: "inherit" });
  execFileSync("java", ["-cp", dir, "com.ddsabag.pratirechev.AlertRulesRun"], { stdio: "inherit" });
  console.log("alert rules: all passed");
} catch (e) {
  console.error("alert rules: FAILED");
  process.exitCode = 1;
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
