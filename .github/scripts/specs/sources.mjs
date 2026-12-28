// sources/index.html: where a car's size, weight, top speed, electric range and 0-100 come from, and under which licence. The figures out of Wikipedia's tables are CC BY-SA 4.0,
// which asks for the names of the works, a link to them and to the licence, a word on what was changed, and the same licence for the files that hold them (specs/).
// The monthly job (specs.mjs) writes the page with the articles this build really used. The shell (colours, header, footer) is the terms page's, so the page keeps the site's look.
//   node .github/scripts/specs/sources.mjs     writes it again out of specs/sources.json, after the look of terms/ changed
import fs from "node:fs";
import path from "node:path";

const esc = s => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const wiki = (lang, t) => `https://${lang}.wikipedia.org/wiki/` + encodeURI(t.replace(/ /g, "_")).replace(/[?#&']/g, encodeURIComponent);
const list = (lang, T) => `<ul lang="${lang}" dir="ltr">` + T.map(t => `<li><a href="${wiki(lang, t)}">${esc(t)}</a></li>`).join("") + "</ul>";
const box = (name, lang, T) => T.length ? `<details class="card"><summary>${name} (${T.length} ערכים)</summary>${list(lang, T)}</details>` : "";
const NAME = "מקורות ורישיונות", ABOUT = "מאיפה מגיעים האורך, הרוחב, המשקל, המהירות המרבית, הטווח החשמלי והזמן מ-0 ל-100 קמ״ש שבדף הרכב, ולפי איזה רישיון.";

/* shell: the terms page as it is now; src: {de, en, accel} titles of articles */
export function page(shell, src) {
  const at = shell.indexOf('<main id="terms">'), end = shell.indexOf("</main>"); if (at < 0 || end < at) throw new Error("the terms page has another shape: sources.mjs cannot take its shell");
  let head = shell.slice(0, at), foot = shell.slice(end + 7);
  const swap = (re, to) => { if (!re.test(head)) throw new Error("the head of the terms page has no " + re); head = head.replace(re, () => to); };
  swap(/<title>[^<]*<\/title>/, `<title>${NAME} | לוחית</title>`);
  swap(/<meta name="description" content="[^"]*">/, `<meta name="description" content="${esc(ABOUT)}">`);
  swap(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="https://luchit.app/sources/">');
  swap(/<meta property="og:url" content="[^"]*">/, '<meta property="og:url" content="https://luchit.app/sources/">');
  swap(/<meta property="og:title" content="[^"]*">/, `<meta property="og:title" content="${NAME} | לוחית">`);
  swap(/<meta property="og:description" content="[^"]*">/, `<meta property="og:description" content="${esc(ABOUT)}">`);
  swap(/<meta name="robots" content="[^"]*">/, '<meta name="robots" content="noindex,follow">');   // a page of credits: for whoever follows the link to it, not for a search
  swap(/<a class="skip" href="#terms">/, '<a class="skip" href="#sources">');
  return head + `<main id="sources">
  <div class="stg">
    <nav class="muted" aria-label="מיקום"><a href="/">לוחית</a> › ${NAME}</nav>
    <h1>${NAME}</h1>
  </div>
  <p>רוב מה שמופיע בדף הרכב מגיע מהמאגרים הפתוחים של משרד התחבורה, כמו שכתוב ב<a href="/terms/">תנאי השימוש</a>. מידות, משקל עצמי, מהירות מרבית, מספר הבוכנות, טווח וצריכה של רכב חשמלי והזמן מ-0 ל-100 קמ״ש לא נמצאים שם, והם מגיעים מהמקורות שכאן.</p>

  <h2>מידות, משקל, מהירות וטווח חשמלי</h2>
  <ul>
    <li><a href="https://opendata.rdw.nl/" target="_blank" rel="noopener">מרשם הרכב של הולנד (RDW)</a>, מאגר פתוח ברישיון <a href="https://creativecommons.org/publicdomain/zero/1.0/" target="_blank" rel="noopener">CC0</a>. לכל גרסה שרשומה בישראל חיפשנו שם את אותה גרסה: אותו שם, אותו מנוע, אותו משקל כולל ואותן שנים.</li>
    <li>המידות נבדקו מול המידות שבטבלאות של ויקיפדיה. גרסה שלא נמכרה בהולנד, או שהרישום שלה שם לא ברור, מקבלת את המידה מהטבלה. כשהמקורות לא מסכימים ואין הכרעה, הנתון לא מוצג.</li>
  </ul>

  <h2>מ-0 ל-100 קמ״ש</h2>
  <p>רוב הזמנים שפורסמו לקוחים מטבלאות המפרט של ויקיפדיה בגרמנית. בכמה עשרות דגמים זה הזמן שפורסם בעיתונות הרכב לגרסה שנמכרת בישראל. לגרסה שאין לה זמן כזה מוצגת הערכה שלנו, לפי ההספק, המשקל, הדלק, ההנעה ותיבת ההילוכים. ברכב היברידי כתוב לפעמים במאגר רק ההספק של מנוע הבנזין, ולכן ההערכה שלו היא לפי דגם אחר של אותו יצרן עם אותו מנוע. כשאין דגם כזה, הנתון לא מוצג.</p>

  <h2>מה שינינו</h2>
  <p>הנתונים נלקחו מהטבלאות, הותאמו לקודי הדגם של משרד התחבורה ועוגלו. רוחב נרשם בלי המראות. נתונים של גרסאות אחרות הושמטו.</p>

  <h2>הרישיון</h2>
  <p>הטבלאות של ויקיפדיה מתפרסמות ברישיון <a href="https://creativecommons.org/licenses/by-sa/4.0/deed.he" target="_blank" rel="noopener">Creative Commons ייחוס-שיתוף זהה 4.0 (CC BY-SA 4.0)</a>, והכותבים של כל ערך רשומים בעמוד הגרסאות הקודמות שלו. הקבצים שלנו שבהם הנתונים האלה, בתיקייה luchit.app/specs/, מתפרסמים באותו רישיון.</p>

  <h2>הערכים שמהם נלקחו הנתונים</h2>
  ${[box("מידות, ויקיפדיה בגרמנית", "de", src.de), box("מידות, ויקיפדיה באנגלית", "en", src.en), box("מ-0 ל-100 קמ״ש, ויקיפדיה בגרמנית", "de", src.accel)].filter(Boolean).join("\n  ")}
</main>` + foot;
}

if (process.argv[1] && import.meta.url === new URL("file://" + path.resolve(process.argv[1])).href) {
  fs.mkdirSync("sources", {recursive: true}); fs.writeFileSync("sources/index.html", page(fs.readFileSync("terms/index.html", "utf8"), JSON.parse(fs.readFileSync("specs/sources.json", "utf8")))); console.log("sources/index.html is written");
}
