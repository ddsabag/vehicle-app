// The paste button of the app: the phone's clipboard goes through android/.../ClipText.java, which hides every word but the few the page
// weighs a number by, and plateInText of index.html picks the plate out of what is left. This runs the real Java and the page's own
// function on made-up texts and checks three things: the right number (or none), the same number as from the whole text, and that no
// other word left the clipboard. Needs javac/java only (the class uses no Android).
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../..");
const SRC = path.join(ROOT, "android/app/src/main/java/com/ddsabag/pratirechev/ClipText.java");
const page = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const part = (re, what) => { const m = page.match(re); if (!m) { console.error(`clip text: ${what} not found in index.html`); process.exit(1); } return m[0]; };
const plateInText = new Function(`const digits = s => String(s || "").replace(/\\D/g, "");\n${part(/^const PLATE_WAYS = \[[\s\S]*?\];/m, "PLATE_WAYS")}\n${part(/^function plateInText\([\s\S]*?^}/m, "plateInText")}\nreturn plateInText;`)();

// sample numbers only: 7654321 and 4444444 are in no register
const P = "7654321", CASES = [
  ["the number alone", "76-543-21", P], ["digits only", "7654321", P], ["with spaces", "76 543 21", P], ["with spaces that do not break the line", "רכב 76\u00a0543\u00a021", P], ["with thin spaces", "76\u202f543\u202f21", P], ["with dots", "רכב 76.543.21", P], ["an invisible mark before it", "\u200f76-543-21", P],
  ["a long dash", "76–543–21", P], ["in a sentence", "מספר הרכב 76-543-21 תודה", P], ["a letter before it", "הרכב ב-7654321", P],
  ["model and year first", "פיג'ו 208 2020, מספר 76-543-21", P], ["model with a digit, year", "מאזדה 3 2018 לוחית 76-543-21", P], ["i20 and year", "יונדאי i20 2019, מספר רישוי 76-543-21", P], ["year right before", "מאזדה 2019 76-543-21", P],
  ["phone first", "050-4444444 הרכב 76-543-21", P], ["phone after", "רכב 76-543-21 טלפון 050-4444444", P], ["phone from abroad first", "+972 50-444-4444 מאזדה 76-543-21", P], ["a bare phone after its word", "טלפון 4444444, רכב 7654321", P],
  ["a date with hyphens first", "טסט עד 12-03-2027, מספר 76-543-21", P], ["a date with dots first", "טסט עד 12.03.2027, מספר 76-543-21", P], ["year and km", "קורולה 2019 85,000 ק״מ, 76-543-21", P],
  ["a price with a comma", "מחיר 85,000 ₪ לוחית 76-543-21", P], ["a price without one", "מחיר 85000 ש״ח לוחית 76-543-21", P], ["our own link", "https://luchit.app/?plate=7654321&s=wa", P], ["our own link in a message", "תראו https://luchit.app/?plate=7654321&s=wa&v=3 שווה", P],
  ["the page's own address", "https://luchit.app/#7654321", P], ["the same with a campaign", "https://luchit.app/?utm_source=x#7654321 שלום", P], ["the same without https", "luchit.app/#7654321", P], ["another site's address with a #", "https://example.com/a#7654321", null],
  ["a link before the number", "https://example.com/item/99887766 מספר 76-543-21", P], ["a code before the number", "קוד 482913, רכב 76-543-21", P],
  ["km right before the number", "45,000 ק״מ 76-543-21", P], ["a price right before the number", "85,000 ₪ 7654321", P], ["a phone with a space first", "050 4444444 דני, רכב 7654321", P], ["a date, then the bare number", "טסט עד 12/03 7654321", P], ["second hand, then the bare number", "מאזדה 3 יד 2 7654321", P],
  ["a phone with a space", "להתקשר 050 4444444", null], ["an office phone with a space", "משרד 03 4444444", null], ["a phone from abroad with spaces", "+972 50 4444444", null], ["a price in one run of digits", "מחיר 1250000 שקל", null], ["a price and nothing after it", "מחיר: 1250000", null], ["shekels after it", "רק 1250000 שקלים", null],
  ["an ad without a plate: 208 2020", "פיג'ו 208 2020 יד 2, 50,000 ק״מ", null], ["an ad without a plate: 320 2018", "ב.מ.וו 320 2018 שמורה", null], ["an ad without a plate: 500 2019", "פיאט 500 2019 במצב מצוין", null], ["an ad without a plate: 2019 120", "קורולה 2019 120 אלף ק״מ", null],
  ["an ad with a phone from abroad", "מאזדה 3 2018 יד 2 +972 50-444-4444", null], ["an ad with a phone", "מאזדה 3 שנת 2018 יד 2 נייד 050-4444444", null], ["a phone without its word", "מאזדה 3 שנת 2018 יד 2 050-4444444 דני", null],
  ["a chassis number", "KMHD381BBHU123456", null], ["a one-time code", "קוד האימות שלך: 482913", null], ["a one-time code in English", "Your code is 482913", null], ["a link with a number", "https://example.com/item/7654321", null], ["words only", "סיסמה: Aa!bcDEf", null], ["nothing", "", null],
];
// a word that left the clipboard as it was: only these may
const MAY = /^(?:[xא]|.*(?:רכב|רישוי|לוחית|מספר|טל|נייד|פלאפון|קוד|מחיר|שקל|ש.?ח|ק.?מ|phone|tel|code).*)$/i;

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "clip-text-"));
fs.writeFileSync(path.join(dir, "ClipTextRun.java"), `package com.ddsabag.pratirechev;
import java.nio.charset.StandardCharsets;
import java.util.*;
public class ClipTextRun {
  public static void main(String[] a) {
    for (String s : a) System.out.println(Base64.getEncoder().encodeToString(ClipText.mask(new String(Base64.getDecoder().decode(s), StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8)) + ".");
  }
}
`);
let fails = 0;
const ok = (c, what) => { console.log(`${c ? "ok   " : "FAIL "} ${what}`); if (!c) fails++; };
try {
  execFileSync("javac", ["-encoding", "UTF-8", "-d", dir, SRC, path.join(dir, "ClipTextRun.java")], { stdio: ["ignore", "inherit", "ignore"] });
  const b64 = s => Buffer.from(s, "utf8").toString("base64") || "";
  // an empty argument would be lost on some shells: the empty text is asked for as the base64 of nothing
  const out = execFileSync("java", ["-cp", dir, "com.ddsabag.pratirechev.ClipTextRun", ...CASES.map(c => b64(c[1]))], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().split("\n");
  CASES.forEach(([name, text, want], i) => {
    const masked = Buffer.from(out[i].replace(/\.$/, ""), "base64").toString("utf8"), got = plateInText(masked), whole = plateInText(text);
    ok((got || null) === want, `${name}: ${want ? "the plate" : "no number"}`);
    if ((whole || null) !== (got || null)) ok(false, `${name}: the app and the page read it differently`);
    const words = masked.split(/[\d\s.,:/₪-]+/).filter(Boolean), left = words.filter(w => !MAY.test(w));
    if (left.length) ok(false, `${name}: ${left.length} word(s) left the clipboard that the page does not need`);
    if (!!text !== !!masked) ok(false, `${name}: ${text ? "a full clipboard reads as empty" : "an empty clipboard reads as full"}`);
  });
  const long = Buffer.from(execFileSync("java", ["-cp", dir, "com.ddsabag.pratirechev.ClipTextRun", b64("מילה ".repeat(3000) + "76-543-21")], { stdio: ["ignore", "pipe", "ignore"] }).toString().trim().replace(/\.$/, ""), "base64").toString("utf8");
  ok(long.length <= 4000, "a very long text is cut, not read to its end");
} catch (e) {
  console.error(`clip text: ${e.message}`);
  fails++;
}
fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `clip text: ${fails} failed` : `clip text: all passed (${CASES.length} texts)`);
process.exit(fails ? 1 : 0);
