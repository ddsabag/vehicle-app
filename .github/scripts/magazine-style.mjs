// The magazine's writing rules, shared by every article generator (docs/magazine-writing-rules.md is the full text, in Hebrew).
//   STYLE_RULES   the rules as prompt text, appended to each generator's system prompt and to the second reading's
//   styleCheck    the part a program can check: stiff wording, a repeated sentence, an over-long sentence, a sentence crowded with numbers
//   node .github/scripts/magazine-style.mjs --selftest
import {pathToFileURL} from "node:url";

// stiff, bureaucratic, translated or machine-like wording: [what is matched, what to write instead]
export const STIFF = [
  ["מהווה", "הוא / היא"], ["מהווים", "הם"], ["היוו", "היו"], ["הינו", "הוא"], ["הינה", "היא"], ["הינם", "הם"], ["על מנת", "כדי"], ["בכדי", "כדי"], ["במידה ו", "אם"],
  ["באופן משמעותי", "מאוד / בהרבה"], ["ניתן ל", "אפשר ל"], ["כמו כן", "גם"], ["יתרה מכך", ""], ["זאת ועוד", ""], ["חשוב לציין", ""], ["ראוי לציין", ""], ["יש לציין", ""],
  ["לסיכום", ""], ["בשורה התחתונה", ""], ["בסופו של דבר", ""], ["לא רק", "גם... וגם"], ["אין ספק", ""], ["נכון להיום", "כיום"], ["וזאת", ""], ["בעידן ה", ""],
  ["מגוון רחב", ""], ["חוויית נהיגה", ""], ["חווית נהיגה", ""], ["פורץ דרך", ""], ["פורצת דרך", ""], ["מהפכני", ""], ["עוצמתי", ""], ["אגרסיבי", ""], ["נוחת בישראל", ""], ["נוחתת בישראל", ""],
  ["לטלטל", ""], ["—", ","], ["–", ","]];
// a model name as the press writes it: a long all-capitals word of the register becomes a capitalised one ("MODEL Y" is "Model Y");
// short codes, anything with a digit and drive-train initials stay ("CX-5", "G6", "HEV", "PHEV", "RAV 4"). A word that the register glued to its number gets its space ("TIGGO8PRO")
const INITIALS = new Set(["PHEV", "MHEV", "FHEV", "TFSI", "MATIC"]);
export const pretty = md => String(md).replace(/\b([SXE])DRIVE(?: ?(\d+)([A-Z])?)?\b/g, (m, d, n = "", l = "") => d.toLowerCase() + "Drive" + n + l.toLowerCase()).replace(/\bRECHARGE(?=[A-Z]\d)/g, "RECHARGE ").replace(/\b([A-Z]{5,})(?=\d)/g, "$1 ").replace(/(\d)(?=(PRO|PLUS|MAX)\b)/g, "$1 ").replace(/[A-Z]{4,}/g, w => INITIALS.has(w) ? w : w[0] + w.slice(1).toLowerCase());
// a Hebrew letter before a name: straight onto a Hebrew one ("וטויוטה"), with a hyphen before a Latin one or a digit ("ו-BYD", "ב-MG3"). GLUED finds the ones without it
export const pre = (letter, name) => letter + (/^[A-Za-z0-9]/.test(name) ? "-" : "") + name;
export const GLUED = /(?<![א-ת"'׳״])[ובכלמשה]{1,3}[A-Za-z][\w-]*/;
// a trailing % flips in right-to-left text, so the prose spells it out: "כ-17%" is "כ-17 אחוזים", and one of them is "כאחוז אחד"
export const percents = t => String(t).replace(/([ובכלמשה]{1,3})-1%/g, "$1אחוז אחד").replace(/(?<![\d.,-])1%/g, "אחוז אחד").replace(/(\d+)%/g, "$1 אחוזים");
// the first sentences of a text that fit in max characters, for a description and for the mail's preview line; when not even one fits, its first words and "…". A point inside a
// number ("פי 2.5") ends nothing
export function opening(text, max) {
  const s = String(text || "").trim(); if (s.length <= max) return s;
  let out = ""; for (const x of s.split(/(?<=[.!?])\s+/)) { const next = out ? out + " " + x : x; if (next.length > max) break; out = next; }
  return out || s.slice(0, max - 1).replace(/\s+\S*$/, "").replace(/[\s,;:(-]+$/, "") + "…";
}
const HEB = "א-ת";
const STIFF_RE = new RegExp(`(?<![${HEB}])(?:[והשבלכמ]{0,2})(${STIFF.map(x => x[0].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|")})`);

export const STYLE_RULES = `The magazine's writing rules (they apply to every field you write):
- One finding per article; the title and the first sentence say it. A number goes in only when it answers a question the reader has about this article's subject, and what it means for the subject is clear from its sentence. Leave out data that is true but off the subject.
- Short sentences, one idea each, an active verb; at most two numbers in a sentence; no sentence over 30 words. Paragraphs of two or three sentences.
- Never repeat a sentence, or the same sentence pattern, anywhere in the article: every part says something the other parts do not. The summary points are three different findings, not the opening paragraph again.
- Numbers: one to ten in words when they count things (שלוש רמות גימור, תשע כריות אוויר), digits from 11 and always for prices, percentages and measures; thousands with a comma; percent as "17%"; "כ-" for an approximation. Agreement: שלושה רכבים, שלוש מסירות, שלוש שנים, שתי גרסאות. A price in running text is "179,900 שקל" (the ₪ sign is for cards and tables).
- A prefix before a digit or a Latin letter takes a hyphen: "ל-484", "מ-179,900". Model names as the press writes them ("טסלה Model Y"), not in capitals.
- Report, never judge: no praise or criticism of a maker, an importer, a dealer, a price or sales. An importer's claim is attributed ("לפי היבואנית"); a driving range is always "טווח מוצהר". A cause is written only when the source documents it; otherwise the fact stands alone, with no guess. "ייתכן", never "זכאי", and at most one "ייתכן" sentence in an article.
- No superlatives, no PR words, no closing summary, no rhetorical questions, no dash as punctuation, no triplets of adjectives, no address to the reader. Never: ${STIFF.filter(x => x[0].length > 1).map(x => x[0]).join(", ")}.`;

const sentences = t => String(t).split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);
const wordsOf = s => s.replace(/[^א-תA-Za-z0-9\s]/g, " ").split(/\s+/).filter(Boolean);
// digits that are a model name (G6, CX-6e, EV5, 3008 after a Latin maker) are not numbers of the sentence
const numbersIn = s => (s.replace(/[A-Za-z]+[-\w]*\d[\w-]*|\d[\w-]*[A-Za-z]+/g, " ").match(/\d[\d,.]*/g) || []).length;
// two sentences are the same when they share nearly all their words (4 words and up)
function same(a, b) {
  const x = new Set(wordsOf(a)), y = new Set(wordsOf(b)); if (x.size < 4 || y.size < 4) return false;
  let n = 0; for (const w of x) if (y.has(w)) n++;
  return n / Math.min(x.size, y.size) >= 0.85 && Math.abs(x.size - y.size) <= 3;
}
// parts: [{name, text}], in page order; a sentence may not repeat inside a part or across parts. Returns "" or the first problem.
export function styleCheck(parts, {maxWords = 30, maxNumbers = 4} = {}) {
  const all = [];
  for (const p of parts) for (const s of sentences(p.text || "")) {
    const m = s.match(STIFF_RE); if (m) return `${p.name}: stiff wording "${m[1]}"`;
    const w = wordsOf(s).length; if (w > maxWords) return `${p.name}: a sentence of ${w} words (at most ${maxWords}): "${s.slice(0, 60)}..."`;
    const n = numbersIn(s); if (n > maxNumbers) return `${p.name}: ${n} numbers in one sentence (at most ${maxNumbers}): "${s.slice(0, 60)}..."`;
    const twin = all.find(o => same(o.s, s)); if (twin) return `${p.name}: repeats a sentence of ${twin.name}: "${s.slice(0, 60)}..."`;
    all.push({name: p.name, s});
  }
  return "";
}

function selftest() {
  let fails = 0; const ok = (c, name) => { console.log((c ? "ok   " : "FAIL ") + name); if (!c) fails++; };
  const P = (name, text) => ({name, text});
  ok(styleCheck([P("lead", "דלק מוטורס מציעה בישראל את מאזדה CX-6e. המחיר מתחיל ב-179,900 שקל.")]) === "", "clean text passes; CX-6e is a name, not a number");
  ok(/stiff/.test(styleCheck([P("lead", "הדגם מהווה תוספת לפלח.")])) && /stiff/.test(styleCheck([P("x", "ולסיכום, זה הכול בינתיים כאן.")])) && styleCheck([P("x", "הרשימה מלאה בכל הנתונים.")]) === "", "stiff words are caught, also behind a prefix, and not inside another word");
  ok(/repeats/.test(styleCheck([P("tldr", "מינואר עד אוקטובר נמסרו 5,341 רכבי XPeng G6 בישראל."), P("body", "מינואר עד אוקטובר 2026 נמסרו 5,341 רכבי XPeng G6 בישראל.")])), "a sentence repeated across parts is caught");
  ok(/numbers/.test(styleCheck([P("x", "נמסרו 10 ועוד 20 ועוד 30 ועוד 40 ועוד 50 רכבים מהדגם.")])) && /words/.test(styleCheck([P("x", Array(32).fill("מילה").join(" ") + ".")])), "a crowded sentence and a long sentence are caught");
  ok(pre("ו", "טויוטה") === "וטויוטה" && pre("ו", "BYD") === "ו-BYD" && pre("ב", "MG3") === "ב-MG3" && pre("ב", "5008") === "ב-5008" && pretty("MG3") === "MG3" && pretty("X1 SDRIVE18I") === "X1 sDrive18i" && pretty("IX3 50 XDRIVE") === "IX3 50 xDrive" && pretty("I5 EDRIVE40") === "I5 eDrive40" && pretty("TIGGO8PRO PHEV") === "Tiggo 8 PRO PHEV" && pretty("JAECOO7") === "Jaecoo 7" && pretty("CLE 300 4MATIC") === "CLE 300 4MATIC" && pretty("XC60 RECHARGET8") === "XC60 Recharge T8" && pretty("EHS7") === "EHS7" && pretty("YARIS CROSS HSD") === "Yaris Cross HSD", "a name as the press writes it, and a Hebrew letter before it");
  ok(GLUED.test("הרכב וBYD") && GLUED.test("(בMG3)") && !GLUED.test("ו-BYD, ב-MG3, מחיר BMW") && !GLUED.test("מנוע ה\u05F3GDI"), "a Hebrew letter that stands right before a Latin name is found");
  ok(percents("ירידה של כ-17%, 1.5% ו-21%") === "ירידה של כ-17 אחוזים, 1.5 אחוזים ו-21 אחוזים" && percents("עלייה קלה של כ-1%") === "עלייה קלה של כאחוז אחד" && percents("1% מהמסירות") === "אחוז אחד מהמסירות", "percentages in words");
  ok(opening("פי 2.5 מהממוצע. בקצה השני פי 0.2.", 20) === "פי 2.5 מהממוצע." && opening("קצר.", 20) === "קצר." && opening("משפט ארוך אחד, שאין בו נקודה עד הסוף", 20) === "משפט ארוך אחד…" && opening("", 20) === "", "the opening of a text ends at a sentence, else at a word");
  ok(STYLE_RULES.includes("ייתכן") && STYLE_RULES.includes("טווח מוצהר") && STYLE_RULES.includes("מהווה"), "the prompt rules carry the fairness and wording rules");
  console.log(fails ? `selftest FAILED (${fails})` : "selftest ok"); process.exit(fails ? 1 : 0);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes("--selftest")) selftest();
