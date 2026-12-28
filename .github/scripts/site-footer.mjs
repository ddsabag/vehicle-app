// The site footer, one source for every page (8.11.2026, Dudu "מאשר" to the CEO thread's layout): the brand line and the social
// pages, three groups of links (בדיקת רכב, לוחית, מידע משפטי), the 20 common models (since 11.11.2026 behind "דגמים נפוצים", a <details> that opens; the footer was 1,100 px tall on a phone), and the page's own data-source
// line with the copyright. pages.mjs (and landing.mjs through it), magazine.mjs and magazine-data.mjs call siteFooter(); index.html,
// business/, privacy.html, accessibility/, terms/ and 404 carry the same markup (apply-footer.mjs writes it into the checked-in pages).
// Colours are the footer's own tokens, so it reads the same on pages with different palettes, in both themes; every link is >= 44 px tall.
import fs from "node:fs";
import {COLOR, RADIUS, SIZE, FONT, fontFaces} from "./brand.mjs";
const L = COLOR.light, D = COLOR.dark;   // the colours come from brand.mjs, the site's one source (design review 20.12.2026)
export const SOC = "<a href=\"https://www.tiktok.com/@luchit.app\" target=\"_blank\" rel=\"noopener me\" data-soc=\"tiktok\" aria-label=\"לוחית בטיקטוק\" title=\"לוחית בטיקטוק\"><svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path fill=\"currentColor\" d=\"M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z\"/></svg></a><a href=\"https://www.instagram.com/luchit.app/\" target=\"_blank\" rel=\"noopener me\" data-soc=\"instagram\" aria-label=\"לוחית באינסטגרם\" title=\"לוחית באינסטגרם\"><svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><rect x=\"3\" y=\"3\" width=\"18\" height=\"18\" rx=\"5\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"/><circle cx=\"12\" cy=\"12\" r=\"4.2\" fill=\"none\" stroke=\"currentColor\" stroke-width=\"2\"/><circle cx=\"17.3\" cy=\"6.7\" r=\"1.3\" fill=\"currentColor\"/></svg></a><a href=\"https://www.facebook.com/profile.php?id=61595507021640\" target=\"_blank\" rel=\"noopener me\" data-soc=\"facebook\" aria-label=\"לוחית בפייסבוק\" title=\"לוחית בפייסבוק\"><svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path fill=\"currentColor\" d=\"M24 12.073C24 5.405 18.627 0 12 0S0 5.405 0 12.073C0 18.1 4.388 23.094 10.125 24v-8.437H7.078v-3.49h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.49h-2.796V24C19.612 23.094 24 18.1 24 12.073z\"/></svg></a><a href=\"https://www.youtube.com/@luchitapp\" target=\"_blank\" rel=\"noopener me\" data-soc=\"youtube\" aria-label=\"לוחית ביוטיוב\" title=\"לוחית ביוטיוב\"><svg viewBox=\"0 0 24 24\" width=\"18\" height=\"18\" aria-hidden=\"true\" focusable=\"false\"><path fill=\"currentColor\" d=\"M23.5 6.19a3.02 3.02 0 0 0-2.12-2.14C19.5 3.55 12 3.55 12 3.55s-7.5 0-9.38.5A3.02 3.02 0 0 0 .5 6.19C0 8.07 0 12 0 12s0 3.93.5 5.81a3.02 3.02 0 0 0 2.12 2.14c1.88.5 9.38.5 9.38.5s7.5 0 9.38-.5a3.02 3.02 0 0 0 2.12-2.14C24 15.93 24 12 24 12s0-3.93-.5-5.81zM9.55 15.57V8.43L15.82 12l-6.27 3.57z\"/></svg></a>";
export const MODELS = [["corolla-413/", "טויוטה קורולה"], ["picanto-885/", "קיה פיקנטו"], ["mazda3-588/", "מזדה 3"], ["sportage-416/", "קיה ספורטאז׳"], ["octavia-676/", "סקודה אוקטביה"], ["tucson-481/", "יונדאי טוסון"], ["outlander-590/", "מיצובישי אאוטלנדר"], ["i10-845/", "יונדאי i10"], ["i20-845/", "יונדאי i20"], ["yaris-672/", "טויוטה יאריס"], ["mazda2-139/", "מזדה 2"], ["rav4-413/", "טויוטה RAV4"], ["ioniq-481/", "יונדאי איוניק"], ["ibiza-778/", "סיאט איביזה"], ["kona-481/", "יונדאי קונה"], ["i30-481/", "יונדאי i30"], ["elantra-481/", "יונדאי אלנטרה"], ["focus-730/", "פורד פוקוס"], ["civic-155/", "הונדה סיוויק"], ["qashqai-637/", "ניסאן קשקאי"]];
export const DISCLAIMER = 'המידע מגיע מהמאגרים הפתוחים של משרד התחבורה ב-<a href="https://data.gov.il/" target="_blank" rel="noopener">data.gov.il</a>, ואינו מחליף נסח רישום רשמי או בדיקה במכון מורשה. לוחית אינה קשורה למשרד התחבורה או לגוף ממשלתי.';
export const FOOTER_CSS = `.ft{--ft-fg:${L.fg};--ft-mu:${L.muted};--ft-ln:${L.line};--ft-ac:${L.accent};max-width:1080px;margin:28px auto 0;padding:18px 22px 24px;border-top:1px solid var(--ft-ln);font-size:.875rem;line-height:1.5;color:var(--ft-mu);box-sizing:border-box;text-align:start}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .ft{--ft-fg:${D.fg};--ft-mu:${D.muted};--ft-ln:${D.line};--ft-ac:${D.accent}}}
:root[data-theme="dark"] .ft{--ft-fg:${D.fg};--ft-mu:${D.muted};--ft-ln:${D.line};--ft-ac:${D.accent}}
.ft a{color:var(--ft-fg);text-decoration:none}.ft a:hover{color:var(--ft-ac);text-decoration:underline}.ft a:focus-visible,.ft summary:focus-visible{outline:3px solid var(--ft-ac);outline-offset:2px;border-radius:4px}
.ft-top{display:grid;gap:14px}
.ft-brand{display:flex;flex-wrap:wrap;align-items:center;column-gap:12px}.ft-brand b{flex:1;color:var(--ft-fg);font-size:1.125rem}.ft-brand p{order:3;flex-basis:100%;margin:0;max-width:40ch}
.ft .soc{display:flex;gap:0;margin:0;margin-inline-end:-10px}.ft .soc a{display:inline-flex;align-items:center;justify-content:center;min-width:44px;min-height:44px;color:var(--ft-mu);padding:0}.ft .soc a:hover{color:var(--ft-ac)}
.ft-cols{display:flex;flex-wrap:wrap;justify-content:space-between;gap:12px 8px;border-top:1px solid var(--ft-ln);padding-top:12px}
.ft h2{margin:0;font-size:.8125rem;font-weight:500;color:var(--ft-mu);line-height:1.4;letter-spacing:.01em}
.ft ul{list-style:none;margin:0;padding:0}.ft li{margin:0;padding:0}
.ft-cols li a,.ft-mdl li a{display:flex;align-items:center;min-height:44px;font-size:.875rem;font-weight:400;line-height:1.25}
.ft-mdl{margin-top:8px;border-top:1px solid var(--ft-ln)}
.ft-mdl summary{display:flex;align-items:center;justify-content:space-between;min-height:48px;cursor:pointer;list-style:none;color:var(--ft-fg);font-weight:500;font-size:.875rem}.ft-mdl summary::-webkit-details-marker{display:none}
.ft-mdl summary::after{content:"";width:8px;height:8px;border:solid var(--ft-mu);border-width:0 2px 2px 0;transform:rotate(45deg);margin:0 6px 4px}.ft-mdl[open] summary::after{transform:rotate(-135deg);margin-bottom:-4px}
.ft-mdl ul{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8.75em),1fr));gap:0 16px;padding-bottom:8px}.ft-mdl li a{font-weight:400;color:var(--ft-mu)}
.ft-legal{margin:0;border-top:1px solid var(--ft-ln);padding-top:12px;font-size:.8125rem;line-height:1.55}.ft-legal>span{display:block}.ft-legal>span+span{margin-top:4px}.ft-legal a{display:inline;min-height:0;color:var(--ft-ac);text-decoration:underline}
@media (min-width:760px){.ft{padding-top:24px}.ft-top{grid-template-columns:minmax(0,1.1fr) minmax(0,3fr);gap:32px}.ft-brand{align-content:start}.ft-cols{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:0 12px;border-top:0;padding-top:0}.ft-mdl ul{grid-template-columns:repeat(5,minmax(0,1fr))}.ft-legal{display:flex;justify-content:space-between;gap:24px}.ft-legal>span+span{margin-top:0;white-space:nowrap}}`;
const year = 2026;
// base: "" for pages beside index.html (relative links, as its footer), "/" for the static pages, the SITE url for generated pages
export function siteFooter({ base = "/", disclaimer = DISCLAIMER, app = false } = {}) {
  const a = (p, t) => `<li><a href="${base}${p}">${t}</a></li>`;
  // the footer brings its own style, so the pages keep their heads as they are (magazine*.mjs rebuild pages.mjs's head from its source)
  return `<style>${FOOTER_CSS}</style><script>textFit()</script><footer class="ft">
<div class="ft-top">
<div class="ft-brand"><b>לוחית</b><p>בדיקת רכב לפי מספר רישוי, מהנתונים הפתוחים של משרד התחבורה.</p><div class="soc" id="soc" role="group" aria-label="לוחית ברשתות">${SOC}</div></div>
<nav class="ft-cols" aria-label="קישורים באתר" id="mdlLink">
<div><h2>בדיקת רכב</h2><ul>${a("check/", "מה אפשר לבדוק")}${a("guide/buy-used-car/", "מדריך לקונה")}${a("model/", "דגמים נפוצים בישראל")}</ul></div>
<div><h2>לוחית</h2><ul>${a("magazine/", "מגזין")}${a("business/", "לעסקים")}${a("about/", "אודות")}<li><a href="mailto:support@luchit.app">יצירת קשר</a></li></ul></div>
<div><h2>מידע משפטי</h2><ul>${a("terms/", "תנאי שימוש")}${a("privacy.html", "מדיניות פרטיות")}${a("accessibility/", "הצהרת נגישות")}</ul></div>
</nav>
</div>
<details class="ft-mdl" id="ftModels"><summary>דגמים נפוצים</summary><ul aria-label="דגמים נפוצים">${MODELS.map(([p, t]) => a("model/" + p, t)).join("")}</ul></details>
<p class="ft-legal"><span class="ft-l">${disclaimer}</span><span>© ${year} לוחית</span></p>
</footer>`;
}

// The site header, one source as the footer (review 12.11 F5: legal and business pages had no header, or a smaller one): the logo with the
// name and the "לבדיקת רכב" button. pages.mjs and landing.mjs write the same markup; apply-header.mjs writes it into the pages kept by hand.
// It brings its own style and colours (the pages' palettes differ), the same rules the generated pages carry in their heads.
// The band a page opens on, as the app's screens do: its title (and what stands beside or under it) on the pale blue-grey, from edge to edge, and on a phone
// the white sheet with round corners over it. <div class="stg">…</div> as the first thing in <main>; a drawn car or an icon's tile stands beside the title.
const STAGE_CSS = `.stg{--s1:${L.stage};--s2:${L.stage2};--s0:${L.bg};--sk:${L.mark};--st:${L.card};display:flex;flex-wrap:wrap;align-items:center;column-gap:18px;margin:-24px 0 0;padding:14px 0 0;border-image:linear-gradient(180deg,var(--s1),var(--s2)) fill 0//0 100vw}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) .stg{--s1:${D.stage};--s2:${D.stage2};--s0:${D.bg};--sk:${D.mark};--st:${D.soft}}}
:root[data-theme="dark"] .stg{--s1:${D.stage};--s2:${D.stage2};--s0:${D.bg};--sk:${D.mark};--st:${D.soft}}
main>.stg{max-width:none}.stg>*{flex:1 0 100%;min-width:0;margin-block:0;box-sizing:border-box}.stg>h1{flex:1 1 8rem;min-width:auto;max-width:100%;overflow-wrap:break-word;padding:8px 0;font-size:min(1.75rem,13vw)}
.stg>svg.bart{flex:0 1 min(140px,34vw);width:min(140px,34vw);height:auto;color:var(--sk)}.stg>.tic{flex:0 0 56px;width:56px;height:56px;display:grid;place-items:center;border-radius:18px;background:var(--st);color:var(--sk)}.stg>.tic svg{width:28px;height:28px}
.stg::after{content:"";flex:1 0 100%;height:24px;margin:18px -22px 0;border-radius:24px 24px 0 0;background:var(--s0)}
@media (min-width:600px){.stg{padding-bottom:26px;margin-bottom:26px}.stg::after{display:none}.stg>svg.bart{flex-basis:190px;width:190px}}
@media (min-width:1000px){.stg{display:grid;grid-template-columns:minmax(0,1fr) auto;column-gap:48px;align-items:start;padding:20px 0 32px}.stg>:is(*,h1){grid-column:1;max-width:708px}.stg>.bart,.stg>.tic{grid-column:2;grid-row:1/span 4;align-self:center}.stg>svg.bart{width:300px}.stg>.tic{width:88px;height:88px;border-radius:24px}.stg>.tic svg{width:40px;height:40px}}`;
/* A browser that enlarges the words alone (Facebook's own, Safari's aA button): index.html's two functions, taken from between its text-fit marks, so the
   site has one copy. The header runs them before anything is drawn, the footer fits its own style */
const APP = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8");
const FIT = (() => {
  const m = APP.match(/\/\* text-fit\b[\s\S]*?\*\/([\s\S]*?)\/\* \/text-fit \*\//);
  if (!m) throw new Error("site-footer: the text-fit marks were not found in index.html");
  return m[1].replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/(^|\s)\/\/ .*$/, "").trim()).filter(Boolean).join("\n");
})();
export const HEADER_CSS = `header.top{background:${L.band};border-bottom:1px solid ${L.line}}header.top .in{max-width:1080px;box-sizing:border-box;margin:0 auto;padding:10px 22px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px}header.top .brand{flex:1 1 9rem;min-width:0;display:flex;align-items:center;gap:10px;color:${L.bandFg};text-decoration:none}header.top img{border-radius:22%}header.top .nm{display:flex;flex-direction:column;line-height:1.15}header.top b{font-size:1.375rem;font-weight:500}header.top small{font-size:.8125rem;font-weight:400;color:${L.bandMuted}}header.top .chk{display:inline-flex;align-items:center;min-height:44px;box-sizing:border-box;background:${L.accent};color:${L.accentFg};border-radius:999px;padding:9px 18px;font-weight:500;font-size:.875rem;text-decoration:none;white-space:nowrap}header.top a:focus-visible{outline:3px solid ${L.accent};outline-offset:2px}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) header.top{background:${D.band};border-color:${D.line}}:root:not([data-theme="light"]) header.top .brand{color:${D.bandFg}}:root:not([data-theme="light"]) header.top small{color:${D.bandMuted}}:root:not([data-theme="light"]) header.top .chk{background:${D.accent};color:${D.accentFg}}:root:not([data-theme="light"]) header.top a:focus-visible{outline-color:${D.accent}}}
:root[data-theme="dark"] header.top{background:${D.band};border-color:${D.line}}:root[data-theme="dark"] header.top .brand{color:${D.bandFg}}:root[data-theme="dark"] header.top small{color:${D.bandMuted}}:root[data-theme="dark"] header.top .chk{background:${D.accent};color:${D.accentFg}}:root[data-theme="dark"] header.top a:focus-visible{outline-color:${D.accent}}
${STAGE_CSS}`;
// style false: the generated pages, whose heads carry these rules (and the magazine's own colours after them)
export function siteHeader({ base = "https://luchit.app/", style = true } = {}) {
  return `${style ? `<style>${HEADER_CSS}</style>` : ""}<script>${FIT}
textSize();textFit()</script><header class="top"><div class="in"><a class="brand" href="${base}"><img src="${base}icon-512.png" alt="" width="44" height="44"><span class="nm"><b>לוחית</b><small>בדיקת רכב לפי מספר רישוי</small></span></a><a class="chk" href="${base}">לבדיקת רכב</a></div></header>`;
}

// The plate field of the site's forms looks like the app's yellow plate, with the blue IL strip (review 12.11 F9). The strip is drawn in
// the field's background, so the forms' markup stays as it is. It stays yellow in both themes, as the app's.
const IL = "data:image/svg+xml," + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="34" height="60" viewBox="0 0 34 60"><rect width="34" height="60" fill="${COLOR.il}"/><text x="17" y="50" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="#fff" text-anchor="middle">IL</text></svg>`).replace(/'/g, "%27");
export const PF_INPUT = `form.pf input{flex:1;min-width:0;box-sizing:border-box;min-height:54px;font-family:inherit;font-size:1.35rem;font-weight:500;padding:6px 10px 6px 44px;border:3px solid ${COLOR.plateEdge};border-radius:9px;background:${COLOR.plate} url("${IL}") left center/34px 100% no-repeat;color:${COLOR.plateInk};direction:ltr;text-align:center;letter-spacing:.05em}form.pf input::placeholder{color:rgba(0,0,0,.58);font-size:1.05rem;font-weight:500}form.pf input:focus-visible{outline:3px solid ${L.accent};outline-offset:2px}@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) form.pf input:focus-visible{outline-color:${D.accent}}}:root[data-theme="dark"] form.pf input:focus-visible{outline-color:${D.accent}}`;   // dark: the ring keeps 3:1 (WCAG 1.4.11)

// ONE plate field for every content page (site design review 20.12, recommendation 2; Dudu chose all seven): the plate of the app's first screen,
// with its proportions (every measure is a share of --h), the blue IL / ישראל strip, digits in Barlow, the example as a hint («למשל» in the text
// font), a worded pill button and a short trust line. It stays yellow in both themes and brings its own colours (the pages' palettes differ), as
// the footer does. It opens the check on the home page with the number after a # (audit 24.12.2026): that part of an address never leaves the browser,
// while ?plate= passed through Cloudflare and GitHub, against the privacy page. The plain GET stays for a browser with no JavaScript. The field takes the
// plate number out of a pasted sentence before the pattern looks at it, so a number copied with an invisible mark, or with words, is not refused or cut in
// the middle (no maxlength for the same reason): the one group of 7 or 8 digits, else the only digits there are, and with two numbers it asks. Never the
// digits glued together: "ביד2 ... 76-543-21" is not 27654321. With enlarged text the button moves under the plate: beside it the first digits were cut
// off, and 76-543-21 read 6-543-21 at 130% on a 360px phone. Product owns it; pages.mjs, landing.mjs and magazine*.mjs place it (SEO).
// PF_INPUT stays until no page uses it.
// Positions are written as top, right, bottom and left: a browser of before 2021 (Chrome under 87, Safari under 14.1) knows no "inset", and there the example
// number fell out of the plate onto the line under it (seen in Chrome 85, 28.12.2026). The app's own page has oldCss() for the same reason.
const PC_FONT = fontFaces({only: ["Barlow 500"]});   // the digits' face and its stand-in, which not every page loads
export const PLATE_CSS = PC_FONT + `form.pcheck{--h:52px;--pc-fg:${L.fg};--pc-mu:${L.muted};--pc-ac:${L.accent};--pc-ac-fg:${L.accentFg};margin:22px 0 26px;padding:0;box-sizing:border-box;text-align:start}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]) form.pcheck{--pc-fg:${D.fg};--pc-mu:${D.muted};--pc-ac:${D.accent};--pc-ac-fg:${D.accentFg}}}
:root[data-theme="dark"] form.pcheck{--pc-fg:${D.fg};--pc-mu:${D.muted};--pc-ac:${D.accent};--pc-ac-fg:${D.accentFg}}
form.pcheck label{display:block;margin:0 0 10px;color:var(--pc-fg);font:500 ${SIZE.card}/1.35 ${FONT.body}}
form.pcheck .pr{display:flex;flex-wrap:wrap;gap:10px;align-items:center}
form.pcheck .pl{position:relative;flex:1 1 calc(var(--h)*3.9);min-width:min(100%,calc(var(--h)*3.9));max-width:calc(var(--h)*4.727);height:var(--h);direction:ltr;border-radius:calc(var(--h)*.115);background:linear-gradient(180deg,${COLOR.plateHi},${COLOR.plate} 42%,${COLOR.plateLo});box-shadow:inset 0 1px 0 rgba(255,255,255,.75),inset 0 -1px 0 rgba(120,80,0,.28),0 0 0 .5px rgba(110,76,0,.45),0 1px 2px rgba(60,42,0,.2),0 9px 20px -8px rgba(70,50,0,.38)}
form.pcheck .pl::after{content:"";position:absolute;top:calc(var(--h)*.05);right:calc(var(--h)*.05);bottom:calc(var(--h)*.05);left:calc(var(--h)*.05);border:1.2px solid ${COLOR.plateInk};border-radius:calc(var(--h)*.075);pointer-events:none}
form.pcheck .pl:focus-within{outline:2px solid var(--pc-fg);outline-offset:3px}
form.pcheck .il{position:absolute;left:calc(var(--h)*.06);top:calc(var(--h)*.06);bottom:calc(var(--h)*.06);width:calc(var(--h)*.4);background:linear-gradient(180deg,#2560ad,#164789);border-radius:calc(var(--h)*.06) 0 0 calc(var(--h)*.06)}form.pcheck .il svg{display:block;width:100%;height:100%}
form.pcheck input{display:block;width:100%;height:100%;box-sizing:border-box;margin:0;border:0;border-radius:0;padding:0 calc(var(--h)*.1) 0 calc(var(--h)*.5);background:transparent;color:${COLOR.plateInk};font:500 min(9.4vw,calc(var(--h)*.76))/1 ${FONT.num};font-variant-numeric:tabular-nums;letter-spacing:.006em;text-align:center;outline:none;-webkit-appearance:none;appearance:none}
form.pcheck input.long{font-size:min(8.6vw,calc(var(--h)*.72))}form.pcheck input::placeholder{color:transparent;opacity:1}
form.pcheck .ex{position:absolute;top:0;bottom:0;left:calc(var(--h)*.5);right:calc(var(--h)*.1);display:none;flex-wrap:wrap-reverse;align-content:flex-end;justify-content:center;gap:0 9px;overflow:hidden;direction:rtl;pointer-events:none;white-space:nowrap;color:#7f5a00;font:400 min(8vw,calc(var(--h)*.64))/1 ${FONT.num}}form.pcheck .ex small{color:#5c4100;font:400 ${SIZE.label}/1 ${FONT.body}}form.pcheck .ex>*{display:flex;align-items:center;height:100%}form.pcheck input:placeholder-shown~.ex{display:flex}
form.pcheck button{flex:0 0 auto;min-height:48px;padding:0 24px;border:0;border-radius:${RADIUS.pill};background:var(--pc-ac);color:var(--pc-ac-fg);font:500 ${SIZE.body}/1 ${FONT.body};cursor:pointer}
form.pcheck button:focus-visible{outline:2px solid var(--pc-fg);outline-offset:3px}
form.pcheck ul{list-style:none;margin:12px 0 0;padding:0;display:flex;flex-wrap:wrap;gap:4px 10px;color:var(--pc-mu);font:400 ${SIZE.label}/1.4 ${FONT.body}}
.stg+form.pcheck{margin-top:4px}form.pcheck li{display:flex;align-items:center;gap:4px;margin:0}form.pcheck li svg{width:15px;height:15px;flex:0 0 auto}
@media (max-width:359px){form.pcheck{--h:46px}form.pcheck .pr{gap:8px}form.pcheck button{padding:0 18px}form.pcheck .ex small{display:none}}`;
// what stands on the blue strip is the app's own drawing (index.html, i-il), not letters: a browser inside an app on Android draws no letters under 8px,
// and the enlarged word came out of the strip
const MARK = (() => {
  const m = APP.match(/<symbol id="i-il" viewBox="([^"]+)">([\s\S]*?)<\/symbol>/);
  if (!m) throw new Error("site-footer: no icon i-il in index.html");
  return `<svg viewBox="${m[1]}">${m[2]}</svg>`;
})();
const PC_CHECK = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="10"/><path d="M8 12l3 3 5-6"/></svg>`;
// label: the line above the plate, in the page's words (escaped here); id: unique on the page; trust: the short line under it, true on
// content pages: free, no sign-up, and where the data comes from
export function plateForm({ action = "https://luchit.app/", label = "בדיקת רכב לפי מספר רישוי", id = "pl", trust = ["בחינם", "בלי הרשמה", "ממאגרי משרד התחבורה"] } = {}) {
  const e = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  return `<form class="pcheck" action="${e(action)}" method="get" role="search" onsubmit="var n=this.plate.value.replace(/\\D/g,'');if(n.length>4){location.href=this.action+'#'+n;return false}"><label for="${e(id)}">${e(label)}</label><div class="pr"><span class="pl"><span class="il" aria-hidden="true">${MARK}</span><input id="${e(id)}" name="plate" inputmode="numeric" autocomplete="off" enterkeyhint="search" oninput="var v=this.value,g,m;if(/[^\\d\\-\\s]/.test(v)){g=v.replace(/[.\\u2010-\\u2015\\u2212\\u05be]/g,'-').match(/\\d[\\d\\-\\s]*/g)||[''];m=g.filter(function(x){return/^[1-9]\\d{6,7}$/.test(x.replace(/\\D/g,''))});if(m.length==1||g.length==1)this.value=v=(m[0]||g[0]).trim()}this.classList.toggle('long',v.length>7)" pattern="[\\s\\-]*(?:[0-9][\\s\\-]*){5,8}" title="מספר רישוי: 5 עד 8 ספרות" required placeholder="למשל 76-543-21"><span class="ex" aria-hidden="true"><small>למשל</small><bdi>76-543-21</bdi></span></span><button type="submit">בדיקה</button></div>${trust && trust.length ? `<ul>${trust.map((t) => `<li>${PC_CHECK}${e(t)}</li>`).join("")}</ul>` : ""}</form>`;
}
