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

// "the list is not complete and is not legal advice" leaves a page only when the terms say it (terms/index.html, 25.12.2026): the document comes first
const terms = (() => { try { return fs.readFileSync("terms/index.html", "utf8"); } catch { return ""; } })();
export const STL_IN_TERMS = /רשימת ההסדרים נאספת מהודעות היבואנים ומהעיתונות ואינה מלאה/.test(terms) && /ייעוץ משפטי/.test(terms);
// above a list of settlements: who decides if a car is in one
export const STL_WHO = "מי נכלל נקבע בתנאי ההסדר, לפעמים לפי מספר השלדה." + (STL_IN_TERMS ? "" : " הרשימה אינה מקיפה ואינה ייעוץ משפטי.");

// a number written with hyphens (a plate, a range of years, a court file) stays on one line: broken at the hyphen, its second part drops to the next line and reads
// as another number. For text that is already escaped and holds no tags
export const oneLine = t => String(t).replace(/\d+(?:-\d+)+/g, '<span style="white-space:nowrap">$&</span>');

// "2026-12-06" as a reader sees it, 6.12.2026
export const dmy = d => /^\d{4}-\d\d-\d\d/.test(d || "") ? String(d).slice(0, 10).split("-").reverse().map((x, i) => i < 2 ? String(+x) : x).join(".") : "";
