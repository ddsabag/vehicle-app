// The magazine's shared page shell (stage 1 of the magazine plan, 23.11.2026): the article template, the magazine home, the about page
// (magazine/about/), magazine/feed.json and the magazine's sitemap entries. magazine.mjs (monthly market article) and magazine-data.mjs
// (data articles) build an article's parts and call article(); rebuildAll() wraps every article already out in the current template again,
// from its own HTML, so the published text and numbers stay exactly as they went out (an article is never rewritten from today's data).
// The css and head() still come from pages.mjs's source text, as before, so the magazine always looks like the rest of the site.
// run: node .github/scripts/magazine.mjs --rebuild-all   (or import rebuildAll)
import fs from "node:fs";
import {siteFooter, siteHeader, HEADER_CSS, PLATE_CSS, plateForm} from "./site-footer.mjs";
import {themeCss, fontFaces} from "./brand.mjs";
import {WHAT_IS, wholeText} from "./page-words.mjs";

export const SITE = "https://luchit.app/";
export const esc = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const unesc = s => String(s).replace(/&(lt|gt|quot|amp);/g, (m, e) => ({lt: "<", gt: ">", quot: '"', amp: "&"}[e]));
// a trailing % flips in right-to-left text, so prose spells it out
export const prPlain = t => esc(t).replace(/(\d+)%/g, "$1 אחוזים");
export const ldTag = o => `<script type="application/ld+json">${JSON.stringify(o).replace(/</g, "\\u003c")}</script>`;
export const crumbLd = items => ({"@context": "https://schema.org", "@type": "BreadcrumbList", itemListElement: items.map(([name, item], i) => ({"@type": "ListItem", position: i + 1, name, ...(item ? {item} : {})}))});
const dmy = d => String(d).slice(0, 10).split("-").reverse().join(".");

// the byline's organisation: every article is signed by the newsroom, which the about page names (magazine article rules, 23.11.2026)
export const ABOUT_URL = SITE + "magazine/about/";
export const AUTHOR = {"@type": "Organization", name: "מערכת לוחית", url: ABOUT_URL};
export const PUBLISHER = {"@type": "Organization", name: "לוחית", url: SITE, logo: {"@type": "ImageObject", url: SITE + "icon-512.png"}};
const ABOUT_UPDATED = "2026-12-27";   // the about page's own "updated" date: change it with its text

// the sections of the magazine home, in their order there; an article's section comes from its slug unless posts.json names one
export const SECTIONS = [
  {id: "market", name: "שוק חודשי", home: "שוק חודשי", kind: "market"},
  {id: "launch", name: "השקות", home: "השקות", kind: "launch"},
  {id: "after-launch", name: "מה קרה אחרי ההשקה", home: "מה קרה אחרי ההשקה", kind: "launch"},
  {id: "recalls", name: "ריקולים", home: "ריקולים", kind: "guide"},
  {id: "offroad", name: "ירדו מהכביש", home: "ירדו מהכביש (רבעוני)", kind: "guide"},
  {id: "guide", name: "מדריך קונים", home: "מדריך קונים", kind: "guide"}
];
export const sectionOf = p => {
  const s = typeof p === "string" ? {slug: p} : p;
  const id = s.section || (/^\d{4}-\d{2}$/.test(s.slug) ? "market" : /^recalls-/.test(s.slug) ? "recalls" : /^offroad-/.test(s.slug) ? "offroad"
    : /^launch-/.test(s.slug) ? "launch" : /^after-/.test(s.slug) ? "after-launch" : "guide");
  return SECTIONS.find(x => x.id === id) || SECTIONS[SECTIONS.length - 1];
};
// the campaign code of an article's share links and feed entry: mag_ + the slug, anything outside [a-z0-9] as _, at most 24 characters
// (the go/ Worker keeps [a-z0-9_] and cuts at 24)
export const cCode = slug => ("mag_" + String(slug).toLowerCase().replace(/[^a-z0-9]/g, "_")).slice(0, 24);

// ---- css and head: pages.mjs's own, read from its source text, plus the magazine's additions
const pagesSrc = fs.readFileSync(".github/scripts/pages.mjs", "utf8");
export const subCss = `.sub{border-inline-start:4px solid var(--accent)}.sub b{display:block;margin-bottom:2px}.sub p{margin:4px 0 12px}.sub .row{display:flex;gap:8px;flex-wrap:wrap}.sub input[type=email]{flex:1 1 220px;min-width:0;font:inherit;padding:10px 12px;border:1px solid var(--line);border-radius:10px;background:var(--bg);color:var(--fg);direction:ltr;text-align:left}.sub input[type=email]:placeholder-shown{direction:rtl;text-align:right}.sub input::placeholder{color:var(--muted);opacity:1}.sub button{flex:1 1 100%;font:inherit;font-weight:700;background:var(--accent);color:#fff;border:0;border-radius:10px;padding:10px 18px;cursor:pointer}.sub button[disabled]{opacity:.6;cursor:default}@media(prefers-color-scheme:dark){.sub button{color:#0e121a}}.sub label{display:flex;gap:8px;align-items:flex-start;margin-top:10px;font-size:.875rem;color:var(--muted);line-height:1.5}.sub label input{margin-top:3px}.sub .nt{margin:8px 0 0;font-size:.8125rem;line-height:1.5;color:var(--muted)}.sub .hp{position:absolute;inset-inline-start:-9999px;width:1px;height:1px;overflow:hidden}.sub .st{min-height:1.4em;margin:8px 0 0;font-size:.875rem}.sub .ok{color:#1d7a46}.sub .er{color:#b3261e}.subbar{background:#e9f6ee;color:#14532d;border-radius:10px;padding:10px 14px;margin:0 0 14px}`;
const magCss = `.bar{display:block;height:8px;border-radius:4px;background:var(--accent);margin-top:4px}.rk{display:grid;grid-template-columns:26px 1fr auto;gap:10px;align-items:center;padding:7px 0;border-bottom:1px solid var(--line)}.rk:last-child{border-bottom:0}.rk i{font-style:normal;font-weight:800;color:var(--muted)}.rk span{font-variant-numeric:tabular-nums;color:var(--muted)}.tag{display:inline-block;background:#eef2fb;color:var(--accent);border-radius:99px;padding:2px 10px;font-size:.8125rem;font-weight:600;text-decoration:none}@media(prefers-color-scheme:dark){.tag{background:#1d2840}}.lst a{display:block;padding:10px 0;border-bottom:1px solid var(--line);color:var(--fg);text-decoration:none}.lst small{display:block;color:var(--muted)}.tldr{border-inline-start:4px solid var(--accent)}.tldr b{display:block;margin-bottom:4px}.tldr ul{margin:0;padding-inline-start:20px}.tldr li{margin:4px 0}.faq h3{font-size:1.125rem;margin:16px 0 4px}.faq p{margin:0}` + subCss + `
header.top{background:var(--card)}header.top small{color:var(--muted)}header.top b{color:var(--fg)}header.top .brand{color:var(--fg)}
main h1{font-size:1.75rem;line-height:1.2;text-wrap:balance;margin:8px 0 10px}main h1::after{display:none}
.hero{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px 16px;margin:0 0 16px}
.hero small{display:block;color:var(--muted);font-size:.875rem}.hero strong{display:block;font-size:2.1rem;line-height:1.2;font-weight:800;font-variant-numeric:tabular-nums}.hero em{font-style:normal;color:var(--muted);font-size:.875rem}
.tldr{border-inline-start-color:var(--plate)}
.rk .bar{background:#9aa0a8;height:6px}.rk:first-child .bar{background:var(--plate)}.rk{padding:10px 0}
.kick{margin:4px 0 0}.byline{margin:0 0 12px;color:var(--muted);font-size:.875rem}.byline a{color:var(--accent);font-weight:700;text-decoration:none}.byline a:hover{text-decoration:underline}
.share{display:flex;flex-wrap:wrap;gap:8px;margin:0 0 16px}.share a,.share button{display:inline-flex;align-items:center;min-height:40px;padding:6px 14px;border:1px solid var(--line);border-radius:99px;background:var(--card);color:var(--fg);font:inherit;font-size:.875rem;font-weight:600;text-decoration:none;cursor:pointer}.share a:hover,.share button:hover{border-color:var(--accent);color:var(--accent)}.share .wa{background:var(--accent);border-color:var(--accent);color:#fff}.share .wa:hover{color:#fff;opacity:.92}@media(prefers-color-scheme:dark){.share .wa,.share .wa:hover{color:#0e121a}}.share.end{margin:16px 0}.share .lbl{flex:0 0 100%;display:flex;align-items:center;gap:6px;font-size:.875rem;font-weight:700;color:var(--muted)}.share .ic{width:18px;height:18px;flex:none}.share a,.share button{gap:7px}
ul.mdl{display:flex;flex-wrap:wrap;gap:8px;list-style:none;padding:0;margin:8px 0}ul.mdl a{display:inline-block;padding:6px 12px;border:1px solid var(--line);border-radius:99px;background:var(--card);font-size:.875rem;text-decoration:none}
p.src{color:var(--muted);font-size:.875rem;border-top:1px solid var(--line);padding-top:10px;margin:24px 0 0}
.dc{position:relative;display:flex;flex-direction:column;justify-content:flex-end;gap:2px;min-height:92px;padding:14px;border-radius:12px;background:linear-gradient(135deg,#eef2fb,#dfe8fb);color:var(--fg);overflow:hidden;box-sizing:border-box}.dc::before{content:"";position:absolute;top:0;inset-inline-start:14px;width:32px;height:4px;border-radius:0 0 3px 3px;background:var(--plate)}.dc b{font-size:1.6rem;line-height:1.1;font-weight:800;color:var(--accent);font-variant-numeric:tabular-nums}.dc small{color:var(--muted);font-size:.8125rem;line-height:1.35}@media(prefers-color-scheme:dark){.dc{background:linear-gradient(135deg,#1a2335,#1d2840)}}
.cover{display:block;background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px;margin:12px 0 8px;color:var(--fg);text-decoration:none}.cover .dc{min-height:168px}.cover .dc b{font-size:2.6rem}.cover h2{font-size:1.375rem;line-height:1.25;margin:12px 4px 6px;text-wrap:balance}.cover p{margin:0 4px 6px;color:var(--muted)}.cover:hover h2{color:var(--accent)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:12px;margin:8px 0}.pc{display:flex;flex-direction:column;gap:8px;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px;color:var(--fg);text-decoration:none}.pc h3{font-size:1.125rem;line-height:1.35;margin:0 2px}.pc:hover h3{color:var(--accent)}.pc time,.cover time{color:var(--muted);font-size:.875rem;margin:0 4px}
.nums{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px;margin:8px 0}.nums a{text-decoration:none}.nums .dc{min-height:104px}.nums .dc i{font-style:normal;font-size:.8125rem;font-weight:700;color:var(--fg)}.nums .dc{background:var(--card);border:0;border-top:4px solid var(--plate);border-radius:16px;justify-content:flex-start;padding:10px 14px 12px;min-height:0;gap:3px;box-shadow:var(--shadow)}.nums .dc::before{display:none}.nums .dc i{font:700 .875rem/1.3 "Assistant",system-ui,sans-serif;color:var(--muted)}.nums .dc b{font:600 1.5rem/1.15 "IBM Plex Mono","Assistant",system-ui,sans-serif;color:var(--fg)}.nums .dc small{font-size:.8125rem}@media(prefers-color-scheme:dark){.nums .dc{background:var(--card)}}
@media(max-width:599px){.nums{grid-template-columns:repeat(auto-fit,minmax(min(100%,8.5rem),1fr))}.grid .pc{display:grid;grid-template-columns:104px 1fr;grid-template-rows:auto 1fr;column-gap:12px;row-gap:4px;align-items:start}.grid .pc .dc{grid-row:1/3;min-height:84px;padding:10px}.grid .pc .dc b{font-size:1.25rem}.grid .pc .dc small{font-size:.8125rem}.grid .pc h3{margin:2px 0 0}.grid .pc time{margin:0}}
.mh{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px}.mh h2{margin-bottom:4px}.mh a{font-size:.875rem}
.facts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0 0 6px}.fact{border:1px solid var(--line);border-radius:12px;padding:8px 10px;background:var(--card)}.fact small{display:block;font-size:.8125rem;color:var(--muted);line-height:1.35}.fact strong{font-size:1.1rem;font-weight:800;line-height:1.3}.fnote{font-size:.875rem;color:var(--muted);margin:0 0 16px}@media(max-width:560px){.facts{grid-template-columns:repeat(2,minmax(0,1fr))}}
.dtw{overflow-x:auto;margin:8px 0 16px}table.dt{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums;font-size:.875rem}table.dt th,table.dt td{text-align:start;padding:5px 8px;border-bottom:1px solid var(--line)}table.dt th{color:var(--muted);font-weight:600}.byline .upd{font-weight:700;color:var(--fg)}
.mimg{margin:0 0 16px}.mimg img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:14px;background:var(--line)}.mimg figcaption{margin-top:6px;font-size:.8125rem;color:var(--muted)}
img.ph{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover;border-radius:10px;background:var(--line)}.cover img.ph{border-radius:12px}
@media(max-width:599px){.grid .pc img.ph{grid-row:1/3;width:104px;aspect-ratio:4/3}}`;
export const css = pagesSrc.match(/const css = `([\s\S]*?)`;/)[1].replace("${HEADER_CSS}", () => HEADER_CSS).replace("${PLATE_CSS}", () => PLATE_CSS).replace("${THEME}${FACES}", () => themeCss() + fontFaces({only: ["Assistant 800", "IBM Plex Mono 600"]})) + magCss;
export const head = new Function("esc", "css", "SITE", "siteHeader", `const PLAY = ${JSON.stringify("https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&referrer=" + encodeURIComponent("utm_source=luchit.app&utm_medium=web&utm_campaign=magazine"))};\n` + pagesSrc.match(/const head = [\s\S]*?\n/)[0] + "\nreturn head;")(esc, css, SITE, siteHeader);
export const foot = `<script src="/lib/cfb.js" defer></script></main>${siteFooter({base: SITE})}</body></html>`;

// ---- the newsletter forms (the top one on the monthly article, the full one on the magazine home; site-smoke looks for id="nl")
// the consent box and the notice under it (Privacy Protection Law, section 11: a free choice, what for, who keeps the address and how to reach them, who it is
// handed to, the right to see, correct and delete), the same in both cards. The form, the confirmation mail and the privacy page promise one thing: the monthly magazine
const CONSENT = `<label><input type="checkbox" name="consent" required> אני מסכים/ה לקבל במייל את המגזין החודשי של לוחית (פרסומת).</label><p class="nt">ההרשמה מרצון, ובלי כתובת אי אפשר לשלוח את המגזין. ההסרה בלחיצה אחת בכל מייל. הכתובת נשמרת אצל לוחית (דודו סבאג, <a href="mailto:support@luchit.app">support@luchit.app</a>) בשירות הדיוור Brevo, רק לשליחה הזאת. אפשר לבקש לעיין, לתקן או למחוק. <a href="/privacy.html" style="white-space:nowrap">מדיניות הפרטיות</a></p>`;
export const subTop = `<form class="card sub subtop" id="nl-top" novalidate aria-labelledby="nl-top-h"><b id="nl-top-h">המגזין החודשי, ישר למייל</b><div class="row"><input type="email" name="email" placeholder="האימייל שלך" autocomplete="email" inputmode="email" required aria-label="כתובת אימייל"><button type="submit">להרשמה</button></div><div class="hp" aria-hidden="true"><label>אל תמלאו שדה זה<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>${CONSENT}<p class="st" id="nl-top-st" role="status" aria-live="polite"></p></form>`;
export const subCard = `<form class="card sub" id="nl" novalidate aria-labelledby="nl-h"><b id="nl-h">המגזין החודשי של לוחית</b><p class="muted">סיכום של שוק הרכב בישראל מנתוני משרד התחבורה, פעם בחודש, ישר למייל.</p><div class="row"><input type="email" name="email" placeholder="האימייל שלך" autocomplete="email" inputmode="email" required aria-label="כתובת אימייל"><button type="submit">להרשמה</button></div><div class="hp" aria-hidden="true"><label>אל תמלאו שדה זה<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>${CONSENT}<p class="st" id="nl-st" role="status" aria-live="polite"></p></form><script>(function(){Array.prototype.forEach.call(document.querySelectorAll("form.sub"),function(f){var st=f.querySelector(".st"),btn=f.querySelector("button");function say(t,c){st.textContent=t;st.className="st "+(c||"")}f.addEventListener("submit",function(e){e.preventDefault();var em=f.email.value.trim();if(!/^[^\\s@]+@[^\\s@.]+(\\.[^\\s@.]+)+$/.test(em)){say("כתובת האימייל אינה תקינה","er");return}if(!f.consent.checked){say("כדי להירשם יש לאשר את תיבת ההסכמה","er");return}btn.disabled=true;say("שולח...");fetch("/api/subscribe",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({email:em,website:f.website.value,consent:true})}).then(function(r){if(!r.ok)throw 0;say("שלחנו אליכם מייל. לחצו בו על \u201Cאישור הרשמה\u201D כדי להשלים.","ok");f.reset()}).catch(function(){say("משהו השתבש. נסו שוב בעוד רגע.","er")}).then(function(){btn.disabled=false})})})})();var sm=/[?&]subscribed=([a-z0-9]+)/.exec(location.search);if(sm){var m=document.querySelector("main")||document.body,d=document.createElement("div");d.className="subbar";d.setAttribute("role","status");d.textContent=sm[1]==="1"?"ההרשמה אושרה. תודה, נתראה בגיליון הבא.":"הקישור לא תקף או שפג תוקפו. נסו להירשם שוב.";m.insertBefore(d,m.firstChild)}</script>`;
export const subScript = (subCard.match(/<script>[\s\S]*?<\/script>/) || [""])[0];
// the closing card that sends the reader to the plate check (no plate in it, so no sample plate is needed)
export const plateCard = plateForm({label: "בדיקת רכב לפי מספר רישוי"});

// ---- share row: WhatsApp first, then Facebook, then copy link. The shared link is the article itself with the same tags the go/ source
// links set (utm_source whatsapp|facebook, utm_medium social, utm_campaign = the article's c code), because /go/ always lands on the home page:
// the reader lands on the article and the share is still counted by network and article (distribution plan, 23.11.2026).
const tagged = (url, src, c) => `${url}?utm_source=${src}&utm_medium=social&utm_campaign=${c}`;
const COPY_JS = `<script>document.addEventListener("click",function(e){var b=e.target.closest&&e.target.closest("button.cp");if(!b)return;var u=b.getAttribute("data-url"),s=b.querySelector("span")||b,t=s.textContent,ok=function(){s.textContent="הקישור הועתק";setTimeout(function(){s.textContent=t},2000)};if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(u).then(ok,function(){window.prompt("",u)});else window.prompt("",u)})</script>`;
// the share row's icons (inline, 18 px, the text colour): the share mark, WhatsApp, Facebook, a link
const IC = {
  share: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="M8.6 10.7l6.8-3.9M8.6 13.3l6.8 3.9"/><circle cx="6" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="5.5" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/><circle cx="18" cy="18.5" r="2.6" fill="none" stroke="currentColor" stroke-width="2"/></svg>',
  wa: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.2l-.3-.2-2.9.8.8-2.8-.2-.3A8.2 8.2 0 0 1 12 3.800zm-3.300 3.900c-.2 0-.5 0-.7.300-.3.300-1 1-1 2.300s1 2.700 1.200 2.900c.1.200 2 3.100 4.900 4.300 2.400 1 2.900.8 3.400.7.5 0 1.700-.7 1.900-1.300.2-.700.2-1.200.2-1.300-.1-.2-.3-.2-.600-.4l-2-.9c-.3-.1-.5-.2-.7.100l-.9 1.100c-.2.200-.3.200-.600.100-.3-.200-1.200-.500-2.300-1.400-.9-.800-1.400-1.700-1.600-2-.2-.300 0-.400.100-.600l.4-.5c.2-.2.2-.3.300-.5.1-.2 0-.4 0-.5l-.9-2.100c-.2-.5-.4-.5-.600-.5z"/></svg>',
  fb: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M13.500 21v-7.500h2.500l.4-3h-2.900V8.600c0-.9.300-1.500 1.500-1.500h1.500V4.400c-.3 0-1.200-.1-2.200-.1-2.200 0-3.700 1.300-3.700 3.800v2.400H8v3h2.600V21z"/></svg>',
  cp: '<svg class="ic" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M10 14a4 4 0 0 0 5.700 0l3-3a4 4 0 0 0-5.700-5.700l-1 1M14 10a4 4 0 0 0-5.700 0l-3 3a4 4 0 0 0 5.700 5.700l1-1"/></svg>'
};
export function shareRow({slug, title, dek, url}, end = false) {
  const c = cCode(slug), hook = String(dek || "").split(/(?<=[.:])\s/)[0];
  const wa = "https://wa.me/?text=" + encodeURIComponent(`${title}\n${hook}\n${tagged(url, "whatsapp", c)}`);
  const fb = "https://www.facebook.com/sharer/sharer.php?u=" + encodeURIComponent(tagged(url, "facebook", c));
  return `<div class="share${end ? " end" : ""}" role="group" aria-label="שיתוף הכתבה"><span class="lbl">${IC.share}שיתוף הכתבה</span><a class="wa" href="${esc(wa)}" target="_blank" rel="noopener" aria-label="שיתוף בוואטסאפ">${IC.wa}וואטסאפ</a><a class="fb" href="${esc(fb)}" target="_blank" rel="noopener" aria-label="שיתוף בפייסבוק">${IC.fb}פייסבוק</a><button type="button" class="cp" data-url="${esc(url)}" aria-live="polite">${IC.cp}<span>העתקת קישור</span></button></div>`;
}

// ---- data cards: the article's lead number (the home cards use them when an article has no photo in magazine/images-ledger.json)
// statOf: {n, l, m} from an article's HTML: its hero card, else the first row of its ranking, else the count of new models it lists
export function statOf(html) {
  const h = String(html).match(/<div class="hero"><small>([\s\S]*?)<\/small><strong>([\s\S]*?)<\/strong>(?:<em>([\s\S]*?)<\/em>)?<\/div>/);
  if (h) return {n: h[2], l: h[1], m: h[3] || ""};
  const rk = String(html).match(/<h2>[^<]*?\(([^)<]+)\)<\/h2><div class="card"><div class="rk"><i>1<\/i><div>(?:<a [^>]*>)?([^<]+)(?:<\/a>)?<span class="bar"[^>]*><\/span><\/div><span>([^<]+)<\/span>/);
  if (rk) return {n: rk[3], l: rk[1], m: `${rk[2]} בראש הרשימה`};
  const nm = (String(html).match(/<h3>[^<]+<\/h3><p class="muted">(?:מסירות ברבעון|מסירה ראשונה): /g) || []).length;
  if (nm) return {n: String(nm), l: nm === 1 ? "דגם או גרסה חדשים ברבעון" : "דגמים וגרסאות חדשים ברבעון", m: ""};
  return null;
}
const heroOf = s => s ? `<div class="hero"><small>${s.l}</small><strong>${s.n}</strong>${s.m ? `<em>${s.m}</em>` : ""}</div>` : "";
const dataCard = s => s ? `<div class="dc" aria-hidden="true"><b>${s.n}</b><small>${s.l}</small></div>` : `<div class="dc" aria-hidden="true"><b>לוחית</b><small>מגזין</small></div>`;

// ---- the article's photo (Dudu 3.12.2026: one relevant Canva image per article). The only source is magazine/images-ledger.json: an entry whose
// page is the article's url gives {url, thumb?, alt, credit, width, height}; seo-check refuses any other <img> on an article. No entry: no photo,
// and the home cards keep the data card. The share card (og.png) stays the article's data card.
const LEDGER_FILE = "magazine/images-ledger.json";
export function photoOf(slug) {
  let l; try { l = JSON.parse(fs.readFileSync(LEDGER_FILE, "utf8")); } catch { return null; }
  const page = `${SITE}magazine/${slug}/`;
  return (Array.isArray(l) ? l : l.images || []).find(x => x && x.page === page && x.url && x.alt && x.credit) || null;
}
const figureOf = ph => ph ? `<figure class="mimg"><img src="${esc(ph.url)}" alt="${esc(ph.alt)}"${ph.width ? ` width="${ph.width}" height="${ph.height}"` : ""} decoding="async" fetchpriority="high"><figcaption>${wholeText(esc(ph.credit))}</figcaption></figure>` : "";
// first: the picture at the top of the page, which the browser should fetch at once; the others wait until they are near the screen
const thumbOf = (ph, first) => `<img class="ph" src="${esc(ph.thumb || ph.url)}" alt=""${ph.width ? ` width="${ph.thumbWidth || ph.width}" height="${ph.thumbHeight || ph.height}"` : ""} ${first ? `fetchpriority="high"` : `loading="lazy"`} decoding="async">`;

// model pages that exist (and are not redirect stubs of merged pages), linked from the article body
const modelOk = sl => { try { const h = fs.readFileSync(`model/${sl}/index.html`, "utf8"); return !/<meta http-equiv="refresh"/.test(h.slice(0, 2000)); } catch { return false; } };
export function modelsOf(body) {
  const seen = new Map();
  for (const m of String(body).matchAll(/<a href="https:\/\/luchit\.app\/model\/([a-z0-9-]+)\/">([^<]+)<\/a>/g)) if (!seen.has(m[1]) && modelOk(m[1])) seen.set(m[1], m[2]);
  return [...seen].map(([slug, name]) => ({slug, name}));
}
// a sentence about the language model never goes on an article: the about page explains how the text is written, once
const noAiNote = h => String(h).replace(/[^.<>]*מודל שפה[^.<>]*\.\s*/g, "");

// ---- the article page. p: {slug, title, desc, published, modified?, updated?, hero?, tldr [html], top?, body (html), source (html), faqLd?, end?}
export function article(p) {
  const url = `${SITE}magazine/${p.slug}/`, sec = sectionOf(p), body = noAiNote(p.body), models = modelsOf(body);
  const hero = p.hero != null && p.hero !== "" ? p.hero : heroOf(statOf(body));
  const modified = p.updated || p.modified || p.published;
  // the article's own share card (og-image.mjs: magazine/<slug>/og.png, 1200x630, from the article's data) when it has one, else the site's
  const og = p.og || SITE + "og.png", photo = photoOf(p.slug);
  const ld = {"@context": "https://schema.org", "@type": "Article", headline: p.title, image: photo ? [photo.url, og] : [og], datePublished: p.published, dateModified: modified, inLanguage: "he", articleSection: sec.name, author: AUTHOR, publisher: PUBLISHER, mainEntityOfPage: url};
  const share = end => shareRow({slug: p.slug, title: p.title, dek: p.desc, url}, end);
  const hd = head(p.title + " | לוחית", p.desc, url, "article"), withOg = p.og ? hd.split(`content="${SITE}og.png"`).join(`content="${esc(p.og)}"`).replace(/(<meta property="og:image:alt" content=")[^"]*"/, `$1${esc(p.title)}"`) : hd;
  return `${withOg.replace("</head>", ldTag(ld) + (p.faqLd ? ldTag(p.faqLd) : "") + ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], [p.title]])) + "</head>")}<p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}magazine/">מגזין</a></p>
<p class="kick"><a class="tag" href="${SITE}magazine/#${sec.id}">${esc(sec.name)}</a></p><h1>${prPlain(p.title)}</h1>
<p class="byline"><a href="${ABOUT_URL}" rel="author">מערכת לוחית</a> · <time datetime="${esc(p.published)}">${dmy(p.published)}</time>${p.updated ? ` · <span class="upd">עודכן ב-<time datetime="${esc(p.updated)}">${dmy(p.updated)}</time></span>` : ""}</p>
${share(false)}
${figureOf(photo)}${hero}
<div class="card tldr"><b>בקצרה</b><ul>${p.tldr.map(t => `<li>${t}</li>`).join("")}</ul></div>
${p.top || ""}
<!--mag:body-->${body}<!--/mag:body-->
${models.length ? `<h2>הרכבים מהכתבה</h2><ul class="mdl">${models.map(m => `<li><a href="${SITE}model/${m.slug}/">${m.name}</a></li>`).join("")}</ul>` : ""}
<p class="src">מקור: ${p.source}</p>
${share(true)}
${p.end != null ? p.end : plateCard}
${COPY_JS}${foot}`;
}

// ---- reading an article back (the legacy template before stage 1, or this one) into its parts
export function parseArticle(html, post) {
  const one = re => (html.match(re) || [])[1];
  const lds = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map(m => { try { return JSON.parse(m[1]); } catch { return {}; } });
  const art = lds.find(j => j["@type"] === "Article") || {}, faqLd = lds.find(j => j["@type"] === "FAQPage") || null;
  const tl = html.match(/<div class="card tldr"><b>בקצרה<\/b><ul>([\s\S]*?)<\/ul><\/div>/);
  const tldr = tl ? [...tl[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map(m => m[1]) : [prPlain(post.lead)];
  const hero = one(/(<div class="hero">[\s\S]*?<\/div>)/) || "";
  let top = "", body;
  if (html.includes("<!--mag:body-->")) {
    body = one(/<!--mag:body-->([\s\S]*?)<!--\/mag:body-->/);
    top = html.includes('<form class="card sub subtop"') ? subTop : "";   // the form as it is now, not as the article was first published with
  } else {
    let rest = tl ? html.slice(html.indexOf(tl[0]) + tl[0].length) : html.slice(html.indexOf("</h1>") + 5);
    const st = rest.match(/^\s*(<form class="card sub subtop"[\s\S]*?<\/form>)/); if (st) { top = subTop; rest = rest.slice(st[0].length); }
    const j = rest.indexOf('<div class="card"><b>בדקו רכב מסוים</b>');
    body = (j >= 0 ? rest.slice(0, j) : rest.slice(0, rest.indexOf("</main>"))).trim();
    if (j < 0) body = body.replace(/<p class="muted">מקור הנתונים:[\s\S]*?<\/p>/, "").replace(/<script src="\/lib\/cfb\.js" defer><\/script>$/, "").trim();
  }
  const end = one(/(<div class="card"><b>בדקו רכב מסוים<\/b>[\s\S]*?<\/a><\/div>)/) || one(/(<form class="pcheck"[\s\S]*?<\/form>)/) ? plateCard : "";   // the old button card and the plate form both re-wrap to the current plateCard
  let source = one(/<p class="src">מקור: ([\s\S]*?)<\/p>/);
  if (!source) {
    const old = one(/<p class="muted">מקור הנתונים: ([\s\S]*?)<\/p>/) || "", asOf = old.match(/נכון ל(-?)<bdi>([^<]*)<\/bdi>/);
    source = "מאגרי משרד התחבורה ב-data.gov.il" + (asOf ? `, נכון ל${asOf[1]}<bdi>${asOf[2]}</bdi>.` : /מסירות של רכבים פרטיים חדשים/.test(old) ? ", מסירות של רכבים פרטיים חדשים." : ".");
  }
  return {slug: post.slug, section: post.section, title: post.title, desc: unesc(one(/<meta name="description" content="([^"]*)"/) || post.lead),
    published: art.datePublished || post.date, modified: art.dateModified, updated: post.updated, og: post.img_1200x630 || null, hero, tldr, top, body, source, faqLd, end};
}

// ---- magazine home: a cover article, the numbers, then one block per section that has posts
// a long figure of the strip of numbers ("179,900 ₪") stays on one line on a narrow phone too, in letters that fit its tile
const oneRow = n => String(n).length > 7 ? `<span style="white-space:nowrap;font-size:min(1em,6vw)">${n}</span>` : n;
export function home(posts) {
  const idxUrl = SITE + "magazine/", stats = new Map();
  for (const p of posts) { try { stats.set(p.slug, statOf(fs.readFileSync(`magazine/${p.slug}/index.html`, "utf8"))); } catch { stats.set(p.slug, null); } }
  const cover = posts[0], rest = posts.slice(1);
  const pic = (p, first) => { const ph = photoOf(p.slug); return ph ? thumbOf(ph, first) : dataCard(stats.get(p.slug)); };
  const card = p => `<a class="pc" href="${SITE}magazine/${p.slug}/">${pic(p)}<h3>${esc(p.title)}</h3><time datetime="${esc(p.date)}">${dmy(p.date)}</time></a>`;
  const coverHtml = cover ? `<a class="cover" href="${SITE}magazine/${cover.slug}/">${pic(cover, true)}<h2>${esc(cover.title)}</h2><p>${esc(cover.lead || "")}</p><span class="tag">${esc(sectionOf(cover).name)}</span> <time datetime="${esc(cover.date)}">${dmy(cover.date)}</time></a>` : "";
  const latest = SECTIONS.map(s => [s, posts.find(p => sectionOf(p).id === s.id)]).filter(([, p]) => p && stats.get(p.slug));
  const nums = latest.length > 1 ? `<h2>במספרים</h2><div class="nums">${latest.slice(0, 4).map(([s, p]) => { const st = stats.get(p.slug); return `<a href="${SITE}magazine/${p.slug}/" aria-label="${esc(s.home)}: ${st.n} ${st.l}${st.m ? ", " + st.m : ""}. ${esc(p.title)}"><div class="dc"><i>${esc(s.home)}</i><b>${oneRow(st.n)}</b><small>${st.l}</small>${st.m ? `<small>${st.m}</small>` : ""}</div></a>`; }).join("")}</div>` : "";
  const secs = SECTIONS.map(s => [s, rest.filter(p => sectionOf(p).id === s.id)]).filter(([, l]) => l.length)
    .map(([s, l]) => `<section id="${s.id}"><h2>${esc(s.home)}</h2><div class="grid">${l.map(card).join("")}</div></section>`).join("");
  // the cover's own section still gets its anchor, so the section link on that article lands on the home page
  const coverAnchor = cover && !rest.some(p => sectionOf(p).id === sectionOf(cover).id) ? `<span id="${sectionOf(cover).id}"></span>` : "";
  const ld = {"@context": "https://schema.org", "@type": "CollectionPage", name: "מגזין לוחית", url: idxUrl, inLanguage: "he", publisher: PUBLISHER, about: {"@id": ABOUT_URL}};
  return `${head("מגזין לוחית: שוק הרכב בישראל בנתונים", "מגזין הנתונים של לוחית: שוק הרכב החודשי, ריקולים, רכבים שירדו מהכביש ודגמים חדשים, מהמאגרים הפתוחים של משרד התחבורה.", idxUrl).replace("</head>", ldTag(ld) + ldTag(crumbLd([["לוחית", SITE], ["מגזין"]])) + "</head>")}<p class="muted"><a href="${SITE}">לוחית</a> › מגזין</p>
<div class="mh"><h1>מגזין לוחית</h1><a href="${ABOUT_URL}">על המגזין</a></div><p class="muted" style="margin-top:0">שוק הרכב בישראל בנתונים, מהמאגרים הפתוחים של משרד התחבורה.</p>
${coverAnchor}${coverHtml}
${nums}
${secs}
${subCard}${foot}`;
}

// ---- the about page: who signs the articles, how AI is used, corrections, sponsored content, contact (once here, never per article)
export function about() {
  const ld = {"@context": "https://schema.org", "@type": "AboutPage", name: "על המגזין", url: ABOUT_URL, inLanguage: "he", dateModified: ABOUT_UPDATED,
    mainEntity: {"@type": "Organization", name: "מערכת לוחית", url: ABOUT_URL, email: "support@luchit.app", parentOrganization: PUBLISHER}};
  return `${head("על המגזין | לוחית", "מי כותב את מגזין לוחית, איך נכתבות הכתבות, איך מתקנים טעויות, מה המדיניות לגבי תוכן ממומן ואיך יוצרים קשר.", ABOUT_URL).replace("</head>", ldTag(ld) + ldTag(crumbLd([["לוחית", SITE], ["מגזין", SITE + "magazine/"], ["על המגזין"]])) + "</head>")}<p class="muted"><a href="${SITE}">לוחית</a> › <a href="${SITE}magazine/">מגזין</a></p><h1>על המגזין</h1>
<p>מגזין לוחית הוא מגזין נתונים על שוק הרכב בישראל: מה נמסר בכל חודש, אילו דגמים עם ריקולים פתוחים, אילו רכבים יורדים מהכביש ואילו דגמים חדשים הגיעו. הכתבות מבוססות על המאגרים הפתוחים של משרד התחבורה ב-data.gov.il ועל מקורות רשמיים, כמו הודעות של יצרנים ויבואנים.</p>
<h2>מי כותב</h2><p>הכתבות מתפרסמות בשם <b>מערכת לוחית</b>. העורך הוא דודו.</p>
<h2>איך נכתבות הכתבות</h2><p>הכתבות מבוססות על המאגרים הרשמיים של משרד התחבורה ועל ההודעות הרשמיות של היצרנים והיבואנים. בכתיבתן אנחנו נעזרים בכלים אוטומטיים, וכל מספר נבדק מול המקור לפני הפרסום. בסוף כל כתבה מופיעה שורת מקור.</p>
<h2>תיקונים</h2><p>כשמתגלה טעות בכתבה, מתקנים אותה ומוסיפים בראש הכתבה שורת "עודכן" גלויה עם תאריך התיקון. אפשר לדווח על טעות בכתובת <a href="mailto:support@luchit.app">support@luchit.app</a>.</p>
<h2>תוכן ממומן</h2><p>כרגע אין במגזין כתבות ממומנות. אם תהיה כתבה כזו, היא תסומן בראשה במילה "פרסומת" ובשם הגוף המממן. כתבות הנתונים (שוק חודשי, ריקולים, ירדו מהכביש והשקות בנתונים) אינן ממומנות אף פעם.</p>
<h2>מה זה לוחית</h2><p>${WHAT_IS} <a href="${SITE}about/">עוד על לוחית ומי מפעיל אותה</a>.</p>
<h2>יצירת קשר</h2><p>שאלות, הערות והצעות לכתבות: <a href="mailto:support@luchit.app">support@luchit.app</a>.</p>
<p class="muted">עודכן לאחרונה: <time datetime="${ABOUT_UPDATED}">${dmy(ABOUT_UPDATED)}</time>.</p>
<p><a href="${SITE}magazine/">לכל הכתבות במגזין</a></p>${foot}`;
}

// ---- magazine/feed.json for marketing (distribution plan, 23.11.2026): one entry per article, newest first
export function feed(posts) {
  return {_about: "Magazine articles for distribution, newest first. Rebuilt by magazine.mjs and magazine-data.mjs; do not edit by hand. kind: market | launch | guide. planned/published: ISO times (planned is null for a piece that was not scheduled). c: the campaign code for go/wa, go/fb and go/ig links. img_*: the data-card images, null until they are built.",
    items: posts.map(p => ({slug: p.slug, title: p.title, dek: p.dek || p.lead || "", kind: sectionOf(p).kind, planned: p.planned || null, published: p.published || p.date,
      unplanned: !!p.unplanned, url: `${SITE}magazine/${p.slug}/`, img_1200x630: p.img_1200x630 || null, img_1080x1350: p.img_1080x1350 || null, c: cCode(p.slug)}))};
}

// ---- sitemap: replace or add each url with its lastmod
export function sitemapSet(entries) {
  let sm = fs.readFileSync("sitemap.xml", "utf8");
  for (const [u, lm] of entries) {
    sm = sm.replace(new RegExp(`\\s*<url><loc>${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</loc>(<lastmod>[^<]*</lastmod>)?</url>`), "");
    sm = sm.replace("</urlset>", `  <url><loc>${u}</loc>${lm ? `<lastmod>${lm}</lastmod>` : ""}</url>\n</urlset>`);
  }
  fs.writeFileSync("sitemap.xml", sm);
}

export function sitemapRemove(urls) {
  let sm = fs.readFileSync("sitemap.xml", "utf8");
  for (const u of urls) sm = sm.replace(new RegExp(`\\s*<url><loc>${u.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}</loc>(<lastmod>[^<]*</lastmod>)?</url>`), "");
  fs.writeFileSync("sitemap.xml", sm);
}

// ---- every article in the current template again (text as published), then the home, about page, feed and sitemap
export function rebuildAll({sitemap = []} = {}) {
  const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8"));
  let n = 0;
  for (const p of posts) {
    const f = `magazine/${p.slug}/index.html`; if (!fs.existsSync(f)) { console.error("no page for", p.slug); continue; }
    fs.writeFileSync(f, article(parseArticle(fs.readFileSync(f, "utf8"), p))); n++;
  }
  fs.writeFileSync("magazine/index.html", home(posts));
  fs.mkdirSync("magazine/about", {recursive: true}); fs.writeFileSync("magazine/about/index.html", about());
  fs.writeFileSync("magazine/feed.json", JSON.stringify(feed(posts), null, 1) + "\n");
  if (!fs.existsSync("magazine/images-ledger.json")) fs.writeFileSync("magazine/images-ledger.json", JSON.stringify({_about: "Every image shown on a magazine page, with its licence: {url, page, date, terms, credit, alt, width, height, thumb?}. magazine-page.mjs shows the entry whose page is the article's url; seo-check refuses an <img> on an article that is not listed here.", images: []}, null, 1) + "\n");
  sitemapSet([[SITE + "magazine/", posts.reduce((d, p) => [d, p.date || "", p.updated || ""].sort().pop(), "")], [ABOUT_URL, ABOUT_UPDATED], ...sitemap, ...posts.filter(p => p.updated).map(p => [`${SITE}magazine/${p.slug}/`, p.updated])]);
  return n;
}
