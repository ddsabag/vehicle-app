// Sentences that several generated pages share (pages.mjs, landing.mjs, model-recalls.mjs, magazine-data.mjs), each in one place, so a page never
// says a thing in its own way. Which reservations a page carries is one decision for the whole site (24.12.2026): only where the law or a licence
// asks for one on that page, or where the sentence beside it is wrong without it; the rest is in the terms.
import fs from "node:fs";

// What לוחית is, in one sentence: the same words on the home page (its questions and its data for search engines), in about/, in the terms, in the magazine's
// about page, in llms.txt and in the store. Search engines and AI engines repeat what the pages agree on. The pages kept by hand carry it as text, and
// seo-check.mjs fails when one of them says it in other words.
export const WHAT_IS = "לוחית (luchit.app) היא אתר ואפליקציית אנדרואיד לבדיקת רכב לפי מספר לוחית הרישוי בישראל.";

// The ministry's list of recalls by plate number. A car enters it only when more than half a year has passed since the importer's letter and the repair
// was not reported, so a newer recall is not in it by design (until 24.12.2026 the pages said "the list comes late" and gave it a date).
// REC_RULE is also the app's sentence (REC_RULE in index.html); once on a page, where the check by plate is explained
export const REC_RULE = "ברשימה של משרד התחבורה מופיע רכב רק אחרי שעברה חצי שנה מהמכתב של היבואן והתיקון לא דווח.";
// once on a page, beside a number that counts cars with an open recall
export const REC_COUNT = "נספרים רכבים שעברה יותר מחצי שנה מהמכתב של היבואן והתיקון לא דווח.";
// the same inside a sentence about one model or one brand: "לכ-28 מכל 1,000 רכבים פעילים מהדגם יש ריקול פתוח: ..."
export const recRate = (per1000, what = "") => `לכ-${per1000} מכל 1,000 רכבים פעילים${what ? " " + what : ""} יש ריקול פתוח: עברה יותר מחצי שנה מהמכתב של היבואן והתיקון לא דווח.`;
// what an open recall leads to, always with its half year (the articles said it without one until 28.12.2026)
export const REC_LATE = "ריקול שלא בוצע תוך שישה חודשים מההודעה עלול למנוע טסט, חידוש רישיון והעברת בעלות.";

// The km of the last test, the changes made to a car and its past owners are published for one kind of car alone: private, first on the road from January 2017 on (both
// registers, read whole on 24 and 27.12.2026). A page that sends a reader to them says whose they are, as the car page does (pastNote in index.html). Until 27.12.2026
// they were promised for every car, also on 23 model pages that hold no such car: models that ended before 2017, and pickups and vans, which are licensed as commercial.
// seo-check.mjs fails a page that promises them and does not say it
export const PAST_CAR = "רכב פרטי שעלה לכביש מ-2017";
// The dates of the last test and of the licence stand in the registers of private and commercial cars and of personal imports (public vehicles: the licence alone). The registers of
// two-wheelers and of vehicles over 3.5 tonnes, with trailers of every weight, have no such column: 621,007 vehicles of 4.9 million on the road (columns read on 28.12.2026). Until
// then check/test/ promised the dates to every vehicle
export const NO_DATES = "לאופנוע, לקטנוע, למשאית ולגרור התאריכים לא מתפרסמים, ואת התוקף בודקים ברישיון הרכב.";

// "the list is not complete and is not legal advice" leaves a page only when the terms say it (terms/index.html, 25.12.2026): the document comes first
const terms = (() => { try { return fs.readFileSync("terms/index.html", "utf8"); } catch { return ""; } })();
export const STL_IN_TERMS = /רשימת ההסדרים נאספת מהודעות היבואנים ומהעיתונות ואינה מלאה/.test(terms) && /ייעוץ משפטי/.test(terms);
// above a list of settlements: who decides if a car is in one
export const STL_WHO = "מי נכלל נקבע בתנאי ההסדר, לפעמים לפי מספר השלדה." + (STL_IN_TERMS ? "" : " הרשימה אינה מקיפה ואינה ייעוץ משפטי.");

// A name, a file number or a sum stays on one line: «S-» with «CROSS» under it reads as two words, the second half of 76-543-21 as another number, and a ₪ that drops to the
// next line belongs to nothing (28.12.2026: 131 names and 39 sums, on six widths of screen). A year behind a Hebrew letter («מ-2017») is left. For text that is already escaped
const WHOLE = /(?:[א-ת]+-)?(?:[A-Za-z0-9]+-)+[A-Za-z0-9]+|[א-ת]+-[A-Za-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)*|(?:[א-ת]+-)?\d[\d,.]* ₪|₪ \d[\d,]*/g;
export const wholeText = t => String(t).replace(WHOLE, '<span style="white-space:nowrap">$&</span>');
// The same over a finished page: the text between the tags of <main>, and no word changes. What already stands in a nowrap, a script, a style, a drawing or a field is left.
// For the pages that a generator writes anew each time (pages.mjs, landing.mjs), never for an article: its text lives in its own page and would keep the tags
const PIECE = /<!--[\s\S]*?-->|<(script|style|svg|textarea|select)\b[\s\S]*?<\/\1>|<(\/?)([a-z][a-z0-9]*)(?:"[^"]*"|'[^']*'|[^'">])*>|[^<]+/gi;
export const whole = html => {
  const a = html.indexOf("<main"), b = html.lastIndexOf("</main>"); if (a < 0 || b < a) return html;
  let tag = "", deep = 0;   // the element that is already kept on one line, and how many of its name are open inside it
  return html.slice(0, a) + html.slice(a, b).replace(PIECE, (t, _, close, name) => {
    if (t[0] !== "<") return tag ? t : wholeText(t);
    if (name) { name = name.toLowerCase(); if (tag) { if (name === tag && !(deep += close ? -1 : 1)) tag = ""; } else if (!close && /style="[^"]*white-space:\s*nowrap/.test(t)) { tag = name; deep = 1; } }
    return t; }) + html.slice(b);
};

// beside the figure of all model years, the one of the years most of the model's cars on the road are of, when the two say different things (offRate in model-versions.mjs)
export const offLate = (r, rel) => r.apart ? `ברכבים משנתון ${r.late.from} ואילך, שהם ${Math.round(r.late.share * 100)}% מהפעילים, הוא ${rel(r.late.rate).trim()}.` : "";
// who stands in the list of models that leave the road more than the average (offTop there)
export const OFF_LIST = "ברשימה דגמים עם לפחות 3,000 רכבים פעילים, שגם בשנתונים החדשים שלהם היחס גבוה מהממוצע.";

// "2026-12-06" as a reader sees it, 6.12.2026
export const dmy = d => /^\d{4}-\d\d-\d\d/.test(d || "") ? String(d).slice(0, 10).split("-").reverse().map((x, i) => i < 2 ? String(+x) : x).join(".") : "";
