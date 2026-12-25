/* Luchit dynamic link preview (Cloudflare Worker, route luchit.app/*).
   Messaging crawlers (WhatsApp, Telegram, Facebook, X, Slack...) get og:title / og:description for
   ?plate= and ?cmp= links; everyone else gets the page untouched. The plate is not logged; the ministry answer for that link is held in the Cloudflare edge cache for 10 minutes (cacheTtl below) so repeated previews do not hit the ministry again.
   Needs luchit.app proxied by Cloudflare (orange cloud). */

/* Short source links (marketing plan decision 1, 2026-10-19): luchit.app/go/<code> answers a 302 to the home page with the channel's
   campaign tags, so a bio link or a post is counted by source (GA4 session source, the page's link_landing event, the Play referrer).
   Optional ?c=<topic> becomes utm_campaign (letters, digits and _ only, as lib/cfb.js keeps them). Sources are letters only, at most 12;
   punctuation pasted after the code (/go/fb. or /go/fb)) is ignored, and an unknown code goes to the home page. */
export const GO = {   // also the source of go/<code>.html on the site itself (go-pages.mjs), for a day on which this Worker does not run
  tiktok: ["tiktok", "social", "bio"], ig: ["instagram", "social", "bio"], fb: ["facebook", "social", "post"], li: ["linkedin", "social", "post"],
  yt: ["youtube", "social", "bio"], wa: ["whatsapp", "social", "message"], mail: ["newsletter", "email", "magazine"],
  press: ["press", "referral", "article"], qr: ["qr", "print", "qr"], dealer: ["dealer", "referral", "dealer"],
};
function goLink(u) {
  const m = u.pathname.toLowerCase().match(/^\/go(?:\/([a-z]*)[^a-z/]*)?\/?$/);
  if (!m) return null;
  const g = Object.hasOwn(GO, m[1] || "") ? GO[m[1]] : null;
  if (!g) return new Response(null, {status: 302, headers: {location: u.origin + "/", "cache-control": "no-store"}});
  const c = (u.searchParams.get("c") || "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 24) || g[2];
  const to = `${u.origin}/?utm_source=${g[0]}&utm_medium=${g[1]}&utm_campaign=${c}`;
  return new Response(null, {status: 302, headers: {location: to, "cache-control": "no-store"}});
}
const CRAWLER = /WhatsApp|TelegramBot|facebookexternalhit|Facebot|Twitterbot|Slackbot|LinkedInBot|Discordbot|SkypeUriPreview|Applebot|Google-PageRenderer|Viber/i;
const DS = "https://data.gov.il/api/3/action/datastore_search?limit=20&resource_id=";
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", RECALL = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", CANCELLED = "851ecab1-0622-4dbe-a6c7-f950cf82abf9";
const CMP_KEYS = ["tozeret_cd", "degem_cd", "shnat_yitzur", "ramat_gimur", "kinuy_mishari", "tozeret_nm", "degem_nm", "sug_degem"];

const clean = s => (t => /^[+.\/\\%-]*$/.test(t) ? "" : t)(String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 60));   // a sign alone ("+") is no name, as on the page
const known = s => (t => /^לא ידוע/.test(t) ? "" : t)(clean(s));   // the registers' "unknown" is no colour and no fuel, as on the page
/* The page's own names of the makers, word for word from index.html (COUNTRIES to makeOf): the first word of the register's name read "ב X3" for a BMW
   and "בי ATTO 3" for a BYD (24.12.2026). After a change there, copy the lines again: test.mjs fails while they differ */
const COUNTRIES = ["יפן", "בריטניה", "אנגליה", "צרפת", "גרמניה", "קוריאה", "ספרד", "צ'כיה", "צכיה", "טורקיה", "סין", 'ארה"ב', "ארהב", "איטליה", "תאילנד", "הודו", "מקסיקו", "הונגריה", "סלובקיה", "פולין", "רומניה", "בלגיה", "שבדיה", "אוסטריה", "פורטוגל", "דרום אפריקה", "ברזיל", "קנדה", "הולנד", "סלובניה", "רוסיה", "מרוקו", "אינדונזיה", "טייוואן", "טאיוואן", "טאיוון", "מלזיה", "ארגנטינה", "סרביה", "פינלנד", "אוזבקיסטן", "וייטנאם"];
const COUNTRY_SFX = new RegExp(`\\s+(${COUNTRIES.join("|")})$`);
/* the register also cuts maker names at about 14 characters and spells some countries its own way ("פולקסווגן גרמנ", "טויוטה ארהב"", "שברולט ד.קוריא"):
   for the shown make, a last word that starts a country name (3 letters or more) or is one of those spellings goes too */
const COUNTRY_CUT = /\s+(ארהב"|תורכיה|ד\.? ?(קור|אפ)\S*)$/;
const cutCountry = n => { n = n.replace(COUNTRY_SFX, "").replace(COUNTRY_CUT, ""); const m = n.match(/\s+(\S{3,})$/); return m && COUNTRIES.some(c => c.startsWith(m[1])) ? n.slice(0, m.index) : n; };
/* the register spells one maker many ways (אאודי / אודי, "ב מ וו ארהב"", "ג'יפ-ישראל"): one name per maker for the buyer */
const MAKE_BASES = ["מרצדס בנץ", "ב מ וו", "אלפא רומיאו", "אסטון מרטין", "רולס רויס", "למבורגיני", "ג'י.אמ.סי", "ג'י.אמ.", "סאנגיונג", "פולקסווגן", "מיצובישי", "שברולט", "סיטרואן", "קרייזלר", "קאדילאק", "פונטיאק", "לינקולן", "לנדרובר", "דאצ'יה", "לנצ'יה", "פיג'ו", "ביואיק", "סובארו", "סוזוקי", "יונדאי", "טויוטה", "וולבו", "הונדה", "ניסאן", "מזדה", "דודג'", "האמר", "איסוזו", "סמארט", "פיאט", "פורד", "אופל", "סאאב", "ג'יפ", "דייהו", "רנו", "קיה", "ניאו", "טסלה", "אאודי"];
const MAKE_FIX = [[/^אודי(?=$|[\s_\-\/])/, "אאודי"], [/^ג'יי\.אמ\.סי/, "ג'י.אמ.סי"], [/^גמס(?=$|[\s_\-\/])/, "ג'י.אמ.סי"], [/^לנציה(?=$|[\s_\-\/])/, "לנצ'יה"], [/^דאציה(?=$|[\s_\-\/])/, "דאצ'יה"], [/^פיגו(?=$|[\s_\-\/])/, "פיג'ו"], [/^(מרוטי סוזוקי|סוזוקי-מרוטי)/, "סוזוקי"], [/^דימלרקריזלר/, "דיימלר קרייזלר"], [/^דיימלר קרייזלר/, "דיימלר קרייזלר"], [/^אף אי דאבל יו(?=$|[\s_\-\/])/, "FAW"], [/^ג'יפ-ישראל/, "ג'יפ"], [/^גיפ-ישראל/, "ג'יפ"]];
/* The register holds the importer's legal spelling ("קיי גי מוביליטי", "ב מ וו"); buyers know the brand: acronym brands are shown in Latin letters.
   [key of the registry spelling (letters only), exact?, shown name, extra words that must still find it in search]. Matching of data keeps using the registry spelling. */
const BRAND_LABELS = [
  ["קייגימוביליט", 0, "KGM", "קיי גי אם קיי ג'י מוביליטי סאנגיונג ssangyong kgm"], ["במוו", 0, "BMW", "ב מ וו במוו ביימוו"], ["ביווידי", 0, "BYD", "בי ווי די"],
  ["מג", 1, "MG", "אם ג'י מ.ג"], ["אםגי", 1, "MG", "אם ג'י מ.ג"], ["מגי", 1, "MG", "אם ג'י מ.ג"], ["דיאס", 1, "DS", "די אס"], ["אסדאבליואמ", 0, "SWM", "אס דאבל יו אם"],
  ["אלאיויסי", 0, "LEVC", "אל אי וי סי"], ["אקסאיוי", 1, "XEV", "אקס אי וי"], ["אקספנג", 1, "XPeng", "אקספנג שיאופנג"],
  ["גיאמסי", 0, "GMC", "ג'י אם סי גמס"], ["גיאםסי", 0, "GMC", "ג'י אם סי גמס"], ["גייאמסי", 0, "GMC", "ג'י אם סי גמס"], ["גמס", 1, "GMC", "ג'י אם סי גמס"],
  ["גאק", 1, "JAC", "ג'אק ג'יי איי סי"], ["גייאיסי", 1, "JAC", "ג'אק ג'יי איי סי"], ["גיאיסי", 1, "GAC", "ג'י איי סי"], ["גיאייסי", 1, "GAC", "ג'י איי סי"],
  ["גאקו", 1, "JAECOO", "ג'אקו"], ["דיאףאסקיי", 1, "DFSK", "די אף אס קיי"], ["מרצדסבנץ", 0, "מרצדס-בנץ", "מרצדס בנץ"], ["מרצדס", 1, "מרצדס-בנץ", "מרצדס בנץ"],
  ["קארמה", 0, "קארמה", ""], ["קואנגיאנג", 0, "KYMCO", "קימקו קואנג יאנג"], ["קימקו", 1, "KYMCO", "קימקו קואנג יאנג"]
];
const BRAND_SEARCH = Object.fromEntries(BRAND_LABELS.filter(b => b[3]).map(b => [b[2], b[3]]).concat([["FAW", "פאו הונגצי אף אי דאבל יו"]]));
const brandKey = s => String(s || "").replace(/[\s.'"׳״`\-_]/g, "");
const brandLabel = name => {
  const k = brandKey(name); if (!k) return name;
  for (const [key, exact, label] of BRAND_LABELS) if (k === key || (!exact && k.startsWith(key))) return label;
  return name;
};
const canonMake = raw => {
  let n = String(raw || "").trim().replace(/_/g, " ").replace(/\s+/g, " ");
  for (const [re, to] of MAKE_FIX) if (re.test(n)) return brandLabel(to);
  for (const b of MAKE_BASES) if (n === b || (n.startsWith(b) && /[\s\-\/]/.test(n[b.length]))) return brandLabel(b);
  return brandLabel(n);
};
/* one reading of a maker's name wherever it stands: a register, the catalogue's index or the model list. Until 12/2026 only the car page cut the short
   country names, so the Lexus TX ("לקסוס ארהב"") stood under a maker of its own in the search and could not be opened from the catalogue */
const makeOf = n => canonMake(cutCountry(String(n || "").trim()).replace(/\s+ד\.?$/, ""));
// maker, model and year as in the page's title: a maker in Latin letters is not said twice ("BYD ATTO 3")
const label = v => {
  const n = clean(v.tozeret_nm), c = clean(v.tozeret_eretz_nm), make = makeOf(c && n.endsWith(" " + c) ? n.slice(0, -c.length - 1) : n), md = clean(v.kinuy_mishari) || clean(v.degem_nm);
  const twice = /^[A-Za-z]/.test(make) && md.toUpperCase().startsWith(make.toUpperCase()) && !/^[A-Za-z]/.test(md.slice(make.length));
  return [twice ? "" : make, md, v.shnat_yitzur].filter(Boolean).join(" ");
};
// rows, or null when the ministry did not answer in time (then that check is left out of the preview, never guessed)
const rows = (id, filters) => fetch(DS + id + "&filters=" + encodeURIComponent(JSON.stringify(filters)), {signal: AbortSignal.timeout(2500), cf: {cacheTtl: 600, cacheEverything: true}})
  .then(r => r.ok ? r.json() : null).then(j => j && j.success ? j.result.records : null).catch(() => null);

/* The licence like licState in index.html: whole calendar days in Israel time, the expiry day itself still valid. A renewal reaches
   the nightly register a day or two late, so a licence that ended 1-LIC_LAG days ago, or one with a last test from LIC_NEAR days before
   the end on that is at most LIC_FRESH days old, is "unknown" (lag / renew), never "expired". */
const LIC_LAG = 3, LIC_NEAR = 30, LIC_FRESH = 30;
const IL = new Intl.DateTimeFormat("en-CA", {timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit"});
const ilToday = () => { const p = Object.fromEntries(IL.formatToParts(new Date()).map(x => [x.type, x.value])); return Date.UTC(+p.year, +p.month - 1, +p.day) / 864e5; };
// a register date as a day number; a zero ("0000-00-00"), pre-1950 or impossible one is no date
const regDay = v => { const m = String(v ?? "").match(/^(\d{4})-?(\d{2})-?(\d{2})/); if (!m || +m[1] < 1950) return null; const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])); return d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d.getTime() / 864e5 : null; };
function licKind(tokef, test) {
  const ex = regDay(tokef); if (ex === null) return null;
  const today = ilToday(), t = regDay(test);
  return ex >= today ? "ok" : t !== null && t >= ex - LIC_NEAR && t >= today - LIC_FRESH ? "renew" : ex >= today - LIC_LAG ? "lag" : "bad";
}
/* A private car's first test comes three years after it went on the road; until then only the fee is paid, so the day its licence ends is not a
   test's (firstTest and licState in index.html, which also know a lease, a rental or a taxi from registers a preview does not ask). "The licence" is
   true for those too, so a preview says it for every such car that had no test of its own so far: the register writes the registration day as the
   "last test" of a car that had none, and a licence that ends 47 months or more after the on-road month means a test that the register does not hold */
function licWord(v) {
  const r = String(v.moed_aliya_lakvish ?? "").match(/^(\d{4})-?(\d{1,2})/), ex = regDay(v.tokef_dt), t = regDay(v.mivchan_acharon_dt);
  if (!r || +r[1] < 1950 || +r[2] < 1 || +r[2] > 12 || ex === null || String(v.sug_degem ?? "").trim().toUpperCase() !== "P") return "טסט";
  const month = n => Date.UTC(+r[1], +r[2] - 1 + n, 1) / 864e5, tested = t !== null && Math.abs(t - month(0)) >= 60;
  return !tested && ex < month(47) ? "רישיון" : "טסט";
}

/* the car and its most important finding: off the road, test expired or not yet seen renewed, open recall, or the test date. A preview stays in
   the chat for good, so it never says "no open recall": the app can mark a car "maybe in a recall" that the per-car list does not hold yet, and the
   list answers 0 rows for every plate while the ministry reloads it overnight. A clean car gets the neutral picture, not the green "no problems". */
async function plateInfo(plate) {
  const [act, rec, can] = await Promise.all([
    rows(ACTIVE, {mispar_rechev: Number(plate)}),
    rows(RECALL, {MISPAR_RECHEV: Number(plate)}),
    rows(CANCELLED, {mispar_rechev: [plate, plate.padStart(7, "0"), plate.padStart(8, "0")]}),   // text column, zero-padded in old rows
  ]);
  if (act === null) return null;   // the active register did not answer: a cancelled row alone is not the car's state (data D9), so the generic preview
  const v = act[0] || (can && can[0]); if (!v) return null;
  const cancelled = act !== null && !act[0] && !!(can && can[0]);   // only when the active register answered and does not list the car
  const lic = cancelled ? null : licKind(v.tokef_dt, v.mivchan_acharon_dt), nRec = rec ? rec.length : null;
  const recs = nRec ? (nRec === 1 ? ", ריקול פתוח" : `, ${nRec} ריקולים פתוחים`) : "";
  const nm = licWord(v); let verdict = "", tone = "";
  if (cancelled) { verdict = "ירד מהכביש"; tone = "bad"; }
  else if (lic === "bad") { verdict = `ה${nm} לא בתוקף` + recs; tone = "bad"; }
  else if (lic === "lag" || lic === "renew") { verdict = `לא ברור אם ה${nm} חודש` + recs; tone = "warn"; }
  else if (nRec) { verdict = nRec === 1 ? "ריקול פתוח אחד" : `${nRec} ריקולים פתוחים`; tone = "warn"; if (lic === "ok") verdict = `${nm} בתוקף, ` + verdict; }
  else if (lic === "ok") { const m = String(v.tokef_dt || "").match(/^(\d{4})-?(\d{2})/); verdict = `${nm} בתוקף` + (m ? ` עד ${m[2]}/${m[1].slice(2)}` : ""); }
  return {label: label(v), fuel: known(v.sug_delek_nm), color: known(v.tzeva_rechev), verdict, tone};
}
/* a compare link: ?cmp=<base64 JSON> (items {p: plate} or {m: model fields}) or ?compare=<plate or model token, comma separated>. A plate is named
   by its car (the first 3, in parallel, inside the same 2.5 s budget) and never printed; a model token is "דגם". */
async function cmpInfo(code, plain) {
  let items;
  try {
    if (plain) items = code.split(",").slice(0, 6).map(x => /^\d{5,8}$/.test(x.trim()) ? {p: x.trim()} : x.trim() ? {t: 1} : null).filter(Boolean);
    else { const j = JSON.parse(decodeURIComponent(escape(atob(code.replace(/-/g, "+").replace(/_/g, "/"))))); items = Array.isArray(j) ? j : []; }
  } catch { return null; }
  if (!items.length || items.length > 6) return null;
  let asked = 0;
  const names = await Promise.all(items.map(async it => {
    if (it.m) return label(Object.fromEntries(CMP_KEYS.map((k, i) => [k, it.m[i]])));
    const p = String(it.p || "").replace(/\D/g, "");
    if (p.length >= 5 && p.length <= 8 && asked++ < 3) { const r = await rows(ACTIVE, {mispar_rechev: Number(p)}); if (r && r[0]) return label(r[0]); }
    return it.p ? "רכב" : "דגם";
  }));
  return {n: items.length, names};
}

export default {
  async fetch(req, env, ctx) {
    ctx?.passThroughOnException?.();   // an error in this code never costs a visitor the page: Cloudflare then asks GitHub as if there were no Worker (24.12.2026)
    const u = new URL(req.url);
    const go = (req.method === "GET" || req.method === "HEAD") && /^\/go/i.test(u.pathname) && goLink(u);
    if (go) return versioned(go, env);
    const res = await fetch(req);
    if (req.method !== "GET" || u.pathname !== "/" || !CRAWLER.test(req.headers.get("User-Agent") || "")) return secured(res, u.pathname, u.search);
    const plate = (u.searchParams.get("plate") || "").replace(/\D/g, "");
    const cmp = u.searchParams.get("cmp"), compare = u.searchParams.get("compare");
    let title, desc, image;
    if ((cmp && cmp.length < 4000) || (compare && compare.length < 400)) {
      const c = await cmpInfo(cmp || compare, !cmp);
      if (c) { title = `השוואת ${c.n} רכבים בלוחית`; desc = (c.names.some(n => n !== "רכב" && n !== "דגם") ? c.names.join(" מול ") + ". " : "") + "טסט, ריקולים, ק״מ ומפרט זה לצד זה, ממאגרי משרד התחבורה."; }
    } else if (plate.replace(/^0+/, "") === "7654321") {   // the app's built-in sample car (DEMO_PLATE): no register holds it, so it is never looked up
      title = "רכב לדוגמה · בדיקת רכב בלוחית";
      desc = "דוח לדוגמה עם נתונים להמחשה. בודקים כל רכב לפי מספר רישוי: בעלויות, טסט, ריקולים וק״מ ממאגרי משרד התחבורה.";
    } else if (plate.length >= 5 && plate.length <= 8) {
      const p = await plateInfo(plate);
      if (p) {
        title = p.verdict ? `${p.label} · ${p.verdict}` : `${p.label} · בדיקת רכב בלוחית`;
        desc = [p.fuel, p.color].filter(Boolean).join(" · ") + (p.fuel || p.color ? ". " : "") + "בעלויות, טסט, ריקולים, ק״מ ושווי משוער ממאגרי משרד התחבורה. לחצו לדוח המלא.";
        if (p.tone) image = `${u.origin}/og-${p.tone}.png`;
      }
    }
    if (!title) return secured(res, u.pathname, u.search);
    const set = (prop, val) => ({element(e) { e.setAttribute("content", val); }});
    const out = new HTMLRewriter()
      .on('meta[property="og:title"]', set("t", title))
      .on('meta[name="twitter:title"]', set("t", title))
      .on('meta[property="og:description"]', set("d", desc))
      .on('meta[name="twitter:description"]', set("d", desc))
      .on('meta[property="og:url"]', set("u", u.origin + "/" + u.search))
      .on('meta[property="og:image"]', set("i", image || u.origin + "/og.png"))
      .on('meta[name="twitter:image"]', set("i", image || u.origin + "/og.png"))
      .on('meta[property="og:image:alt"]', set("a", image ? "דוח רכב בלוחית" : "לוחית, בדיקת רכב לפי מספר"))
      .transform(res);
    return secured(versioned(out, env), u.pathname, u.search);
  },
};

// Security headers on every answer (CEO review 12.11.2026, F2): GitHub Pages cannot set them. Nothing users see changes: the CSP is
// Report-Only (the browser notes in its own console what it would block), and the other three are the standard safe values. No report reaches us:
// there is no report-uri, because each report would cost a request of the day's free quota. So "no violation" is known only from a check that
// opens the pages and reads the console (product, 24.12.2026: ten devices, none). Before enforcing: the same check over every kind of page with
// the CSP enforced on a local copy. A header the origin already sends is kept as it is.
export const CSP = ["default-src 'self'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob: cdn.jsdelivr.net static.cloudflareinsights.com",
  "connect-src 'self' data.gov.il raw.githubusercontent.com cdn.jsdelivr.net cloudflareinsights.com", "img-src 'self' data: blob: https:",
  "style-src 'self' 'unsafe-inline'", "font-src 'self' data:", "worker-src 'self' blob:", "object-src 'none'", "base-uri 'none'", "frame-ancestors 'self'", "form-action 'self'"].join("; ");
// worker-src, and blob: and 'wasm-unsafe-eval' in script-src: the readers of a photo and of a document run in a worker made from a blob, and the photo
// reader's engine is WebAssembly in a file of the page's own memory (checked against its fingerprint in index.html, sealed()). With the policy in force on a
// local copy the readers work in Chrome and today's Safari; the engine of iOS 15.4 does not know 'wasm-unsafe-eval' and stops the photo reader
// (product, 25.12.2026). /embed/ holds the box that other sites show in a frame of their own
// (embed/box): there the rule about frames is left out, so that enforcing the CSP will not blank the box on their pages (product, 24.12.2026)
export const CSP_EMBED = CSP.replace(" frame-ancestors 'self';", "");
export const HEADERS = { "strict-transport-security": "max-age=15552000", "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
// a car link (?plate=, ?cmp=, ?compare=) carries a licence plate: it stays out of every search index. The page's canonical is only a hint; this is a rule
const CAR_LINK = /[?&](?:plate|cmp|compare)=/i;
export function secured(r, path = "", search = "") {
  let out;
  try { out = new Response(r.body, r); } catch { return r; }   // an answer that cannot be copied goes out untouched
  for (const [k, v] of Object.entries(HEADERS)) if (!out.headers.has(k)) out.headers.set(k, v);
  if (CAR_LINK.test(search)) out.headers.set("x-robots-tag", "noindex");
  if (/^text\/html/i.test(out.headers.get("content-type") || "") && !out.headers.has("content-security-policy-report-only")) out.headers.set("content-security-policy-report-only", /^\/embed\//i.test(path) ? CSP_EMBED : CSP);
  return out;
}

// which version answered (binding CF_VERSION_METADATA in wrangler.toml): the Workers deploy check waits for the new one
function versioned(r, env) {
  const id = env?.CF_VERSION_METADATA?.id;
  if (!id) return r;
  const named = new Response(r.body, r);
  named.headers.set("x-luchit-version", id);
  return named;
}
