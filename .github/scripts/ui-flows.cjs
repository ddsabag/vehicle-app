// UI flows: walks the real page like a person does (home, a check, every tab, "הרכבים שלי", "התראות", settings, compare, the "+",
// Back, the top-bar search) and measures the layout after EVERY step, not only on a still screen. Phase C of the UI guardian.
//   blocking (exit 1): script errors, a step that lands on the wrong screen or state (journey rules below), the navigation bar moving or
//                      changing size between screens, horizontal overflow, an element pushed past the screen edge, the website's frame
//                      (a footer under every screen; on a wide screen no floating button, share and save with their words), a phone's
//                      bottom bar growing past one row
//   warning:           layout shift (CLS) inside a step above 0.1, a short label that wraps onto a second line, two controls overlapping,
//                      text cut off, the bottom bar covering the end of the page, the content column changing width between screens,
//                      a control dropped to a line of its own, content wider than its column, the same car offered twice on one screen
// Each run: device x theme x data state (no cars / one car / many cars with long names) x journey. Registry answers are mocked
// (no network); "offline" and "registry error" are journeys of their own. "keeps" fills in what a person keeps (a nickname, the file's
// service, km, a policy and its expiry, the look, the fuel price, the alerts), opens the page again and finds each in its place.
// Then the sweep: every control of every screen pressed one at a time; one that changes nothing is a dead control (see SWEEP below).
// --no-fonts serves no font files: a first visit to the site on a slow line draws in the phone's own font (font-display:optional),
// which is wider than Assistant, so a label that fits in Assistant can wrap there.
// --engine webkit walks the journeys in Safari's engine instead of Chromium: nearly every phone that opens the website is an iPhone,
// and every browser on an iPhone draws with WebKit. Each run there gets a browser profile on disk, as Safari has: a test context that
// keeps nothing (like a private window) refuses to store a file in the page's database. The car file keeps a document's bytes there
// since 27.10, and docs-private.cjs checks that case on its own.
// The browser tool of July 2022 (Playwright 1.23, Safari's engine of iOS 15.4) walks them too, in its own container (ui-guardian.yml): the
// iPhone 6s, 7 and first SE stay on iOS 15 for good. So nothing here may ask the tool for something it did not have then.
// Every run starts as a person who has seen the iPhone sheet "לוחית במסך הבית" (shown once, after the first car saved on an iPhone):
// it covers the page 0.9 s after that save, so it would block whatever the journey does next. "home-sheet" checks the sheet itself.
// Usage: node .github/scripts/ui-flows.cjs [--quick] [--shots] [--no-sweep] [--no-fonts] [--engine chromium|webkit] [--filter <regex>] [--out <dir>]
// The real app on an Android emulator (app-real.cjs) loads this file for the same fixtures, journeys and rules: run on its own, it tests
// in the browser; required, it only hands them over.
const fs = require("node:fs"), http = require("node:http"), path = require("node:path");

const ROOT = process.cwd();
const args = process.argv.slice(2), arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : null; };
const QUICK = args.includes("--quick") || !!process.env.UF_QUICK, SHOTS = args.includes("--shots"), NO_SWEEP = args.includes("--no-sweep"), NO_FONTS = args.includes("--no-fonts");
const FILTER = arg("--filter") ? new RegExp(arg("--filter")) : null, ENGINE = arg("--engine") || "chromium";
const OUT = path.resolve(arg("--out") || path.join(ROOT, "ui-flows"));

const MIME = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json", ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".webmanifest": "application/manifest+json" };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p.endsWith("/")) p += "index.html";
  if (NO_FONTS && p.startsWith("/lib/fonts/")) { res.writeHead(404); res.end(); return; }
  const f = path.join(ROOT, p);
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end(); return; }
  res.writeHead(200, { "content-type": MIME[path.extname(f)] || "application/octet-stream" }); fs.createReadStream(f).pipe(res);
});

// ---- fixtures (example plates only)
const iso = (n) => { const d = new Date(); d.setDate(d.getDate() + n); return d.toISOString().slice(0, 10) + "T00:00:00"; };
const day = (n) => iso(n).slice(0, 10);
const CAR = { _id: 1, mispar_rechev: 1234567, tozeret_nm: "טויוטה יפן", kinuy_mishari: "COROLLA", degem_nm: "ZRE172", shnat_yitzur: 2021, tzeva_rechev: "לבן", sug_delek_nm: "בנזין", tokef_dt: iso(400), mivchan_acharon_dt: iso(-330), moed_aliya_lakvish: "2021-5", tozeret_cd: 1, degem_cd: 1, nefach_manoa: 1798, baalut: "פרטי" };
const CAR2 = { ...CAR, _id: 2, mispar_rechev: 4444444, tozeret_nm: "מרצדס בנץ גרמניה", kinuy_mishari: "GLE 450 4MATIC COUPE AMG LINE PREMIUM PLUS", degem_nm: "GLE450-4MATIC-COUPE-X", tzeva_rechev: "אפור כהה מטלי פנינה", tozeret_cd: 9, shnat_yitzur: 2023 };
const RECS = { 1234567: CAR, 4444444: CAR2 };
// the ministry's per-car list of unfixed recalls: 1234567 has one open (16100, as the many-cars fixture keeps it), so its recalls tab is
// walked and a tapped recall alert has a tab to open
const OPEN_RECALLS = { 1234567: [{ _id: 1, MISPAR_RECHEV: 1234567, RECALL_ID: 16100, SUG_RECALL: "רגיל", TAARICH_PTICHA: iso(-200) }] };
const S1 = { plate: "1234567", title: "טויוטה COROLLA", sub: "2021 · לבן", at: 1, reg: "active", tokef: day(400), mivchan: day(-330), recalls: 0, checked: 1, owners: 1, active: true, events: [], alerts: true, color: "לבן" };
const MANY = [
  { plate: "1234567", title: "טויוטה COROLLA", sub: "2021", nick: "רכב המשפחה", at: 1, reg: "active", tokef: day(25), mivchan: day(-340), recalls: 1, recIds: "16100", checked: 1, owners: 1, active: true, events: [], alerts: true, color: "כסף מטלי" },
  { plate: "4444444", title: "מרצדס בנץ GLE 450 4MATIC COUPE AMG LINE PREMIUM", sub: "2023", nick: "הרכב של העבודה עם שם ארוך מאוד שלא נגמר", at: 2, reg: "active", tokef: day(-12), mivchan: day(-377), recalls: 2, checked: 1, owners: 3, active: true, events: [], alerts: true, color: "אפור כהה מטלי פנינה" },
  // made-up plates in the pattern the still-screen guardian uses (ui-guardian.cjs), never a real car's
  ...[["11122233", "מאזדה CX-5", "אדום"], ["33344455", "סקודה OCTAVIA", "שחור"], ["55566677", "יונדאי IONIQ 5", "לבן"], ["88899900", "קיה SPORTAGE", "כחול"], ["22233344", "פולקסווגן GOLF", "אפור"], ["44455566", "הונדה CIVIC", "כסף"]]
    .map(([plate, title, color], i) => ({ plate, title, sub: String(2016 + i), at: 3 + i, reg: "active", tokef: day(60 + 40 * i), mivchan: day(-300 + 20 * i), recalls: 0, checked: 1, owners: 1 + (i % 3), active: true, events: [], alerts: true, color })),
];
const OWNER = { mine: '{"1234567":1}', svc: JSON.stringify({ 1234567: { log: [{ id: 1, d: day(-140), km: 63900, type: "טיפול תקופתי", cost: 1250, note: "" }, { id: 2, d: day(-20), km: 66100, type: "קריאת ק״מ", cost: 0, note: "" }], meta: null } }) };
// every saved car of the fixtures answers from the registry mock too (its maker and model from the saved title)
for (const it of MANY) if (!RECS[+it.plate]) { const [mk, ...md] = it.title.split(" "); RECS[+it.plate] = { ...CAR, _id: +it.plate, mispar_rechev: +it.plate, tozeret_nm: mk, kinuy_mishari: md.join(" "), shnat_yitzur: +it.sub, tzeva_rechev: it.color }; }
// the "models" journey: a list as models.mjs writes it (a fuel's letter and its price: p petrol, y a hybrid that is not plugged in, h a plug-in), with one
// model written in two spellings, the older one cheaper. And two models' versions: next year's is in the register before that year begins, and with the
// counts of cars, which the catalogue adds, two years that nobody bought and one that hardly anybody did
const YEAR = new Date().getFullYear();
const MODEL_LIST = [["טויוטה", "COROLLA", YEAR - 6, YEAR, 125, "סדאן", "p125|y140"], ["מיצובישי", "OUTLANDER", YEAR - 6, YEAR, 160, "פנאי-שטח", "p160|h195"], ["קיה", "PICANTO", YEAR - 6, YEAR + 1, 62, "הצ'בק", "p62", 1400, 5, 60, 900, 0, YEAR], ["קיה", "PICANT0", YEAR - 6, YEAR - 1, 50, "הצ'בק", "p50"]];
const VERSIONS = [["PICANTO", YEAR + 1, "GT"], ["PICANTO", YEAR, "BASE"], ["PICANTO", YEAR, "PLUS"], ["PICANTO", YEAR - 1, "BASE"], ["COROLLA", YEAR, "SUN", 0], ["COROLLA", YEAR - 1, "SUN", 0], ["COROLLA", YEAR - 2, "SUN", 3], ["COROLLA", YEAR - 3, "SUN", 900]].map(([name, y, trim, cars], i) => ({ _id: i + 1, tozeret_cd: name === "COROLLA" ? 413 : 81, tozeret_nm: name === "COROLLA" ? "טויוטה" : "קיה", tozeret_eretz_nm: "יפן", degem_cd: i + 1, degem_nm: "TEST" + i, sug_degem: "P", kinuy_mishari: name, shnat_yitzur: y, ramat_gimur: trim, koah_sus: 84 + i, nefah_manoa: 1248, delek_nm: "בנזין", technologiat_hanaa_nm: "הנעה רגילה", automatic_ind: 1, merkav: "הצ'בק", mispar_dlatot: 5, mispar_moshavim: 5, ...(cars === undefined ? {} : { mispar_rechavim_pailim: cars }) }));
// the registry (data.gov.il) as the journeys see it: the fixture cars, an empty answer for everything else; gov = "500", "abort" or
// "slow" for the error journeys, "models" for the versions above
const govRoute = (r, gov) => {
  const u = r.request().url(), json = (body) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  if (gov === "500") return r.fulfill({ status: 500, headers: { "access-control-allow-origin": "*" }, body: "" });   // an error the page can read, as the registry sends it
  if (gov === "abort") return r.abort("internetdisconnected");
  if (gov === "slow") return new Promise((ok) => setTimeout(ok, 25000)).then(() => r.abort()).catch(() => {});
  if (/[?&]limit=0\b/.test(u)) return json({ success: true, result: { records: [], total: 120000 } });
  if (gov === "models" && u.includes("142afde2")) { const q = decodeURIComponent(u), got = VERSIONS.filter((v) => q.includes(v.kinuy_mishari)); return json({ success: true, result: { records: got, total: got.length } }); }
  const asked = [...new Set((decodeURIComponent(u).match(/\d{7,8}/g) || []).map(Number))];   // one car, or a whole list of them (the list check)
  const recs = u.includes("053cea08") ? asked.map((p) => RECS[p]).filter(Boolean) : u.includes("36bf1404") ? asked.flatMap((p) => OPEN_RECALLS[p] || []) : [];
  return json({ success: true, result: { records: recs, total: recs.length } });
};
const STATES = {
  empty: {},
  owner: { savedVehicles: JSON.stringify([S1]), recentPlates: '["1234567"]', ...OWNER },
  one: { savedVehicles: JSON.stringify([S1]), recentPlates: '["1234567"]' },
  many: { savedVehicles: JSON.stringify(MANY), recentPlates: JSON.stringify(["4444444", "1234567", "11122233", "33344455", "55566677", "88899900"]) },
};

// the app's bridge as MainActivity defines it, so the app runs here call what the phone has (a share, the calendar, the voice search)
// and nothing the phone lacks; the presses that reach outside the page count as an effect for the sweep, the bookkeeping ones do not
const BRIDGE = (() => { try { const j = fs.readFileSync(path.join(ROOT, "android/app/src/main/java/com/ddsabag/pratirechev/MainActivity.java"), "utf8"); return [...j.matchAll(/@JavascriptInterface\s+public\s+[\w<>[\]]+\s+(\w+)\s*\(/g)].map((m) => m[1]); } catch { return ["alertsState", "setAlerts", "askReview", "checkUpdate", "logEvent", "setAnalytics", "setLandscape", "syncSaved"]; } })();
// the bookkeeping calls: the page reports, or asks the phone, without a press doing anything (setBars follows every change of screen)
const QUIET_BRIDGE = ["logEvent", "logError", "setAnalytics", "syncSaved", "checkUpdate", "setTheme", "setBars", "systemDark", "alertsState"];
// the consumer plans are retired (PRO_LOCK false, decision a): a run in which the page starts billing or a purchase is blocking, not bookkeeping
const BILLING_BRIDGE = /^(?:billingInit|purchase)/;
const UA = {
  app: "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/AP2A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.0.0 Mobile Safari/537.36",
  phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  android: "Mozilla/5.0 (Linux; Android 14; SM-A546B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Mobile Safari/537.36",
  tablet: "Mozilla/5.0 (iPad; CPU OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  desk: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/129.0.0.0 Safari/537.36",
};
// two devices for one journey each: a phone whose main pointer reads as fine (some Android 12 WebViews, a stylus, a mouse plugged in), whose
// keyboard must still move the bottom bar aside, and an iPad on its side (the website's bar at the top, a touch screen)
const PEN = { id: "app-360-pen", ua: "app", w: 360, h: 780, touch: false, only: ["keyboard"] };
const DEVICES = QUICK
  ? [{ id: "app-360", ua: "app", w: 360, h: 780 }, { id: "web-390", ua: "phone", w: 390, h: 760 }, { id: "web-1280", ua: "desk", w: 1280, h: 860 }, PEN]
  : [{ id: "app-320", ua: "app", w: 320, h: 640 }, { id: "app-360", ua: "app", w: 360, h: 780 }, { id: "app-412", ua: "app", w: 412, h: 860 },
     { id: "web-320", ua: "phone", w: 320, h: 568 }, { id: "web-390", ua: "phone", w: 390, h: 760 }, { id: "android-360", ua: "android", w: 360, h: 760 },
     { id: "web-768", ua: "tablet", w: 768, h: 1024 }, { id: "web-1024", ua: "desk", w: 1024, h: 768 }, { id: "web-1280", ua: "desk", w: 1280, h: 860 }, { id: "web-1440", ua: "desk", w: 1440, h: 900 },
     PEN, { id: "web-1180-touch", ua: "tablet", w: 1180, h: 820, mobile: false, touch: true, only: ["bar-field"] }];
const THEMES = QUICK ? ["light"] : ["light", "dark"];

// ---- findings
const findings = [];   // {sev: "block"|"warn", kind, run, step, msg}
const add = (sev, kind, run, step, msg) => { findings.push({ sev, kind, run, step, msg }); };

// ---- what is measured after every step
async function measure(page) {
  return page.evaluate(() => {
    // inside a closed <details> (outside its summary) nothing is drawn, though Chromium still gives the boxes a size
    const shut = (e) => { for (let d = e.parentElement && e.parentElement.closest("details:not([open])"); d; d = d.parentElement && d.parentElement.closest("details:not([open])")) { const s = d.querySelector(":scope > summary"); if (!s || !s.contains(e)) return true; } return false; };
    const vis = (e) => { if (!e) return false; const b = e.getBoundingClientRect(), cs = getComputedStyle(e); return b.width > 0 && b.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0" && !shut(e) && !e.closest("[hidden]"); };
    const R = (e) => { const b = e.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; };
    const label = (e) => (e.getAttribute("aria-label") || e.textContent || e.className || e.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
    const W = innerWidth, sheet = [...document.querySelectorAll(".sheet:not([hidden]), .doc-view, #roadSheet")].filter(vis).pop();
    const nav = document.getElementById("bnav"), navIn = nav && nav.querySelector(".bnav-in");
    const navBox = nav && vis(nav) ? { bar: R(nav), inner: navIn ? R(navIn) : null, items: [...nav.querySelectorAll("[data-nav], .bn-brand")].filter(vis).map((e) => (e.dataset.nav || e.className) + ":" + R(e).join(",")) } : null;
    const out = document.getElementById("out"), col = out && vis(out) ? R(out) : null;
    // .report: the paper of a PDF, off the screen while it is drawn (seconds on a busy machine)
    const scope = [...document.querySelectorAll("body *")].filter((e) => !e.closest("#sprite,svg,script,style,noscript,.sr-only,.report") && (!sheet || sheet.contains(e)) && vis(e));
    const scroller = (e) => { for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) { const o = getComputedStyle(p).overflowX; if (o === "auto" || o === "scroll" || o === "hidden" || o === "clip") return true; } return false; };
    const outside = scope.filter((e) => { const b = e.getBoundingClientRect(); return (b.right > W + 1 || b.left < -1) && getComputedStyle(e).position !== "fixed" && !scroller(e) && b.width < W * 3; }).map(label);
    const ctrls = scope.filter((e) => e.matches("button,a[href],[role=tab],[role=button],summary,select,input:not([type=hidden]):not([type=file]):not([type=checkbox]):not([type=radio]),.chip,.rc"));
    // lines of text inside an element (text nodes only: an icon beside the words is not a second line)
    const lines = (e) => { const rs = []; const w = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { if (!n.textContent.trim() || !vis(n.parentElement)) continue; const r = document.createRange(); r.selectNodeContents(n); for (const x of r.getClientRects()) if (x.width > 1) rs.push(x); }
      rs.sort((a, b) => a.top - b.top); let n = 0, bottom = -1e9; for (const x of rs) if (x.top >= bottom - 2) { n++; bottom = x.bottom; } else bottom = Math.max(bottom, x.bottom); return n; };
    // a short label that runs onto a second line ("השוואה" under the facts, a chip broken in two)
    const wraps = ctrls.filter((e) => { if (!e.matches("button,a,[role=tab],.chip,.rc") || e.matches(".pr")) return false; const t = e.textContent.replace(/\s+/g, " ").trim(); if (!t || t.length > 26 || e.querySelector("small,br,.t,b + span") || getComputedStyle(e).flexDirection === "column") return false; return lines(e) > 1; }).map(label);
    // two controls on top of each other: compared only inside the same layer (the page, or one fixed / sticky bar), boxes per line for inline links
    const layer = (e) => { for (let p = e; p && p !== document.body; p = p.parentElement) { const ps = getComputedStyle(p).position; if (ps === "fixed" || ps === "sticky") return p; } return null; };
    // the button that clears a search field lies inside the field, whose text ends before it
    const boxes = ctrls.filter((e) => !e.matches(".note a, #mdlLink a, .mq-x")).map((e) => ({ e, L: layer(e), rs: getComputedStyle(e).display === "inline" ? [...e.getClientRects()] : [e.getBoundingClientRect()] })), overlaps = [];
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], c = boxes[j]; if (a.L !== c.L || a.e.contains(c.e) || c.e.contains(a.e) || (a.e.parentElement === c.e.parentElement && [a.e, c.e].some((e) => e.matches("[data-rm]")))) continue;
      if (a.rs.some((p) => c.rs.some((q) => Math.min(p.right, q.right) - Math.max(p.left, q.left) > 4 && Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 4))) overlaps.push(label(a.e) + " ⟷ " + label(c.e));
    }
    const clipped = scope.filter((e) => { const cs = getComputedStyle(e); return e.children.length === 0 && e.textContent.trim().length > 2 && (cs.overflow.includes("hidden") || cs.overflowX === "clip") && cs.textOverflow !== "ellipsis" && e.scrollWidth > e.clientWidth + 2; }).map(label);
    // the plate field is no leaf the rule above sees: the number in it, the example while it is empty (an input cannot measure its
    // placeholder: its hidden copy .pp at full size times --pf is what is drawn, index.html fitPlate) and the words of the blue strip
    const pl = document.getElementById("plate");
    if (pl && vis(pl) && (!sheet || sheet.contains(pl))) {
      const cs = getComputedStyle(pl), room = pl.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight), pp = pl.parentElement.querySelector(".pp"), il = pl.parentElement.querySelector(".il");
      if (pl.value && pl.scrollWidth > pl.clientWidth + 2) clipped.push(`the plate field: ${pl.value}`);
      if (!pl.value && pp && pp.getBoundingClientRect().width * parseFloat(pl.style.getPropertyValue("--pf") || "1") > room + 2) clipped.push(`the plate field: ${pl.placeholder}`);
      if (il) for (const w of il.children) if (w.getBoundingClientRect().width > il.getBoundingClientRect().width + 1) clipped.push(`the plate strip: ${w.textContent}`);
    }
    // siblings of one row of chips / tabs / buttons at different heights (one of them wrapped or squeezed)
    const ragged = [];
    for (const row of document.querySelectorAll(".rc-row, .tabs, .in-alt, .pills, .yrs, .lvl, .seg, .hr-p, .chips, .try")) {
      if (!vis(row) || (sheet && !sheet.contains(row))) continue;
      const kids = [...row.children].filter((k) => vis(k) && k.matches("button,a,.chip,.rc,[role=tab]"));
      const byTop = {}; for (const k of kids) { const b = k.getBoundingClientRect(); (byTop[Math.round(b.top / 4)] = byTop[Math.round(b.top / 4)] || []).push(Math.round(b.height)); }
      for (const hs of Object.values(byTop)) if (hs.length > 1 && Math.max(...hs) - Math.min(...hs) > 3) ragged.push(`${row.className.split(" ")[0]}: ${hs.join("/")}px`);
    }
    // a control that wrapped onto a line of its own at the end of a wrapping row of facts or chips (the compare button under the pills)
    const orphans = [];
    for (const row of scope.filter((e) => { const cs = getComputedStyle(e); return cs.display.includes("flex") && cs.flexWrap === "wrap" && cs.flexDirection.startsWith("row") && e.children.length > 1; })) {
      const kids = [...row.children].filter(vis); if (kids.length < 2) continue;
      const lines = []; for (const k of kids) { const b = k.getBoundingClientRect(), l = lines.find((x) => Math.abs(x.top - b.top) < b.height / 2); if (l) l.k.push(k); else lines.push({ top: b.top, k: [k] }); }
      if (lines.length < 2) continue; const last = lines[lines.length - 1].k;
      if (last.length === 1 && last[0].matches("button,a") && lines.slice(0, -1).some((l) => l.k.length > 1 && l.k.some((k) => !k.matches("button,a")))) orphans.push(`"${label(last[0])}" in .${(row.className || row.tagName).split(" ")[0]}`);
    }
    // content wider than its own column: past the edge of the main column on a wide screen, where nothing should bleed into the margin
    const colBox = out && out.getBoundingClientRect(), padL = out ? parseFloat(getComputedStyle(out).paddingLeft) : 0, padR = out ? parseFloat(getComputedStyle(out).paddingRight) : 0;
    // the part of a box that is drawn: cut by every parent that clips (a name ending in "…" inside its card is not past the column)
    const drawn = (e) => { const b = e.getBoundingClientRect(); let l = b.left, r = b.right; for (let p = e.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowX !== "visible") { const q = p.getBoundingClientRect(); l = Math.max(l, q.left); r = Math.min(r, q.right); } return { left: l, right: r, width: r - l }; };
    const bleed = W >= 700 && colBox && !sheet ? [...out.querySelectorAll("*")].filter((e) => vis(e) && !e.closest("svg")).filter((e) => { const cs = getComputedStyle(e); return e.children.length === 0 || (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== getComputedStyle(document.body).backgroundColor) || parseFloat(cs.borderTopWidth) > 0 || cs.boxShadow !== "none"; }).filter((e) => { const b = drawn(e); return b.width > 20 && (b.left < colBox.left + padL - 2 || b.right > colBox.right - padR + 2) && !e.closest(".cfab,.toast,.cmp-n.on") && !layer(e); })   /* the names over a comparison stand on a band that runs to the edges of the window */.filter((e, i, a) => !a.some((x) => x !== e && x.contains(e))).map((e) => label(e) + ` (${Math.round(drawn(e).left - colBox.left - padL)}/${Math.round(colBox.right - padR - drawn(e).right)}px)`) : [];
    // an English name cut at its START: a nowrap ellipsis cuts a right-to-left line at its left edge, which is where an English run begins
    // ("טויוטה LLA…" for COROLLA, QA thread 28.10; index.html cutHtml). A run of Latin letters whose first letter is not drawn while a later one is
    for (const e of scope) {
      if (getComputedStyle(e).textOverflow !== "ellipsis" || e.scrollWidth <= e.clientWidth + 1) continue;
      const tw = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
      for (let n; (n = tw.nextNode());) {
        if (!vis(n.parentElement)) continue;
        const d = drawn(n.parentElement), seen = (i) => { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect(); return b.width > 0 && b.left + b.width / 2 > d.left && b.left + b.width / 2 < d.right; };
        for (const m of n.textContent.matchAll(/[A-Za-z][\w.\-/]*(?:\s+[\w.\-/]+)*/g)) {
          const last = m.index + m[0].length - 1;
          if (!seen(m.index) && [...Array(last - m.index)].some((_, k) => /\S/.test(m[0][k + 1]) && seen(m.index + k + 1))) clipped.push(`${label(e)} (English cut at its start: ${m[0].slice(0, 20)})`);
        }
      }
    }
    // the same car offered twice on one screen (a rail and a row of recent checks listing the same plates). Not on התראות: that list has
    // one item per issue, so a car with a recall and a test due rightly shows up in both
    const opens = {}; if (document.body.dataset.screen !== "alerts") for (const e of document.querySelectorAll("#out [data-open]")) if (vis(e) && (!sheet || sheet.contains(e))) opens[e.dataset.open] = (opens[e.dataset.open] || 0) + 1;
    const twice = Object.entries(opens).filter(([, n]) => n > 1).map(([p]) => p);
    let covered = null; if (navBox && getComputedStyle(nav).position === "fixed" && nav.getBoundingClientRect().top > innerHeight / 2 && !sheet) {
      const y0 = scrollY; scrollTo(0, document.documentElement.scrollHeight); const top = nav.getBoundingClientRect().top;
      const last = [...document.querySelectorAll("#out *, body > footer *")].filter((e) => vis(e) && e.children.length === 0 && e.textContent.trim()).pop();
      if (last && last.getBoundingClientRect().bottom > top + 1) covered = label(last); scrollTo(0, y0);
    }
    const h = document.querySelector("#out .vh-t, #out > .vhead h2, #chead .ch-t b");
    // where the words themselves sit (a range over the text), not the heading's box
    const tr = h && (() => { const r = document.createRange(); r.selectNodeContents(h); const b = r.getBoundingClientRect(); return [Math.round(b.left), Math.round(b.top), Math.round(b.width), Math.round(b.height)]; })();
    const title = h && vis(h) && !sheet ? { kind: h.matches("#chead *") ? "chead" : "vhead", r: tr, fs: getComputedStyle(h).fontSize } : null;
    const plate = document.getElementById("plate"), mp = document.querySelector("#chead .mini-plate");
    // the car header's worded buttons (share, save): the words against the button's own fill, passing up through clear backgrounds (1.41: on
    // the wide website the outlined pill outranked the filled save button and drew white words on white)
    const rgb = (c) => (c.match(/[\d.]+/g) || []).map(Number), lum = (c) => c.slice(0, 3).reduce((t, v, i) => { v /= 255; return t + [0.2126, 0.7152, 0.0722][i] * (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); }, 0);
    const fill = (e) => { for (let n = e; n; n = n.parentElement) { const c = rgb(getComputedStyle(n).backgroundColor); if (c.length >= 3 && (c.length < 4 || c[3] > 0.5)) return c; } return [255, 255, 255]; };
    const chInk = [...document.querySelectorAll("#chead .ch-w")].filter((e) => vis(e) && vis(e.querySelector(".ch-l"))).map((e) => { const a = lum(rgb(getComputedStyle(e.querySelector(".ch-l")).color)), b = lum(fill(e));
      return [e.dataset.act || e.dataset.cf, Math.round((Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05) * 10) / 10]; });
    const one = (s) => [...document.querySelectorAll(s)].some(vis);
    return {
      // the website's frame: the footer on every screen, the first visit's example, compare as a floating button or in the title row,
      // the words beside share and save on the wide car header, the tab's own title
      vw: W, vh: innerHeight, footer: one("body > footer"), intro: one("#out .hero .try"), fab: one(".cfab"), tbCmp: one("#out .vh-w[data-act=carsFab]"), chLabels: [...document.querySelectorAll("#chead .ch-l")].filter(vis).length, chInk, docTitle: document.title,
      // the user's own car is always a saved one: its header has the road documents in the star's place
      starOn: (document.querySelector("#chead [data-act=save]") || { getAttribute: () => "" }).getAttribute("aria-pressed") === "true" || !!document.querySelector("#chead [data-cf=road]"),
      listed: [...document.querySelectorAll("#out [data-open]")].map((e) => e.dataset.open),
      screen: document.body.dataset.screen, tab: typeof currentTab !== "undefined" ? currentTab : null, carOn: !!mp, carPlate: mp ? mp.textContent.replace(/\D/g, "") : "",
      home: !!document.getElementById("homeMark"), fileDoor: !!document.querySelector("#out [data-act=fileHome]"), snack: (document.querySelector("#snack span") || {}).textContent || "", sheet: sheet ? (sheet.id || sheet.className) : null, url: location.pathname + location.search + location.hash, hist: history.length,
      focus: document.activeElement ? (document.activeElement.id || document.activeElement.tagName) : null, plateVal: plate ? plate.value : null,
      navCur: (document.querySelector("#bnav [aria-current=page]") || { dataset: {} }).dataset.nav || null,
      nav: navBox, col, over: document.documentElement.scrollWidth - W, outside: [...new Set(outside)].slice(0, 8), wraps: [...new Set(wraps)].slice(0, 8), ragged: [...new Set(ragged)],
      overlaps: [...new Set(overlaps)].slice(0, 8), orphans: [...new Set(orphans)].slice(0, 4), twice, bleed: [...new Set(bleed)].slice(0, 4), clipped: [...new Set(clipped)].slice(0, 8), covered, msg: [...document.querySelectorAll("#out .msg")].filter(vis).map((m) => m.textContent).join(" | "),
      loading: !!document.querySelector("#out .skl, #out [aria-busy=true]") || (document.getElementById("go") || {}).disabled === true,
      cls: window.__cls ? window.__cls.v : 0, y: Math.round(scrollY), title,
    };
  });
}

// ---- journeys: each step acts, then says what must be true (true, or the problem in words; {warn} for a softer expectation).
// c: {dev, theme, state, app, plate}
const nav = (n) => async (p) => p.click(`#bnav [data-nav="${n}"]`);
// a car is on the screen, or a message instead of it. The header's small plate is in the page from the start and is drawn only once the
// large plate has scrolled away, so a wait for it to be seen would run to its end
const settle = (p) => p.waitForFunction(() => document.body.dataset.screen === "car" || [...document.querySelectorAll("#out .msg:not([aria-busy])")].some((e) => e.getClientRects().length), null, { timeout: 15000 }).catch(() => {});
const check = (which) => async (p, c) => {
  const plate = which || c.plate;
  if (!c.app && c.dev.w >= 1000 && await p.locator("#bnPlate").isVisible()) { await p.fill("#bnPlate", plate); await p.press("#bnPlate", "Enter"); }
  else { if (!(await p.locator("#plate").isVisible())) await p.click('#bnav [data-nav="search"]'); if (!(await p.locator("#plate").isVisible())) await p.click('#bnav [data-nav="search"]'); await p.fill("#plate", plate); await p.press("#plate", "Enter"); }
  await settle(p);
};
// Back: the app's own handler in the browser, the browser's Back on the web, the phone's Back key on the emulator (c.back)
const back = async (p, c) => { if (c.back) await c.back(p, c); else if (c.app) await p.evaluate(() => window.appBack()); else await p.goBack({ waitUntil: "commit" }).catch(() => {}); };
// The page takes two presses at one place within half a second as one, for an unsteady hand (PRESS in index.html). A journey presses like a person who looks at the screen
// between two presses: half a second from one to the next. "press-twice" is the journey of the fast ones, and it presses by itself.
const LAST_TAP = new WeakMap();
const tap = (sel) => async (p) => {
  const left = 550 - (Date.now() - (LAST_TAP.get(p) || 0)); if (left > 0) await p.waitForTimeout(left);
  await p.locator(sel).locator("visible=true").first().click({ timeout: 4000 }); LAST_TAP.set(p, Date.now());
};
/* two presses in the same place, as fast as a finger that presses twice. The second one does not wait until the page has answered the first: on a slow machine that put more
   than half a second between them, and then they are two presses (28.12.2026, the engine of iOS 15.4 on GitHub, where the page was right and the journey fell) */
const twice = (sel) => async (p) => { const b = p.locator(sel).locator("visible=true").first(); await b.scrollIntoViewIfNeeded(); const r = await b.boundingBox(), x = r.x + r.width / 2, y = r.y + r.height / 2; const first = p.mouse.click(x, y); await p.waitForTimeout(90); await Promise.all([first, p.mouse.click(x, y)]); await p.waitForTimeout(250); };
// the presses that open a car from a list, in this look and in the next one: a car, a row of a checked list, an alert that is a button as a whole; and the check of a list of cars
const CARS_IN = "#out [data-open], #out [data-bulkcar], #out .ccard[data-aitem]", LISTED = "#bulkOut [data-open], #out [data-bulkcar]";
const checkList = async (p) => { await nav("search")(p); await tap("#out [data-act=bulk]")(p); await p.fill("#bulkIn", MANY.map((x) => x.plate).join("\n")); await tap("#out [data-act=bulkRun]")(p);
  await p.waitForFunction(([sel, k]) => document.querySelectorAll(sel).length === k && !document.querySelector("#bulkOut [role=status]"), [LISTED, MANY.length], { timeout: 20000 }).catch(() => {}); };
const tapIf = (sel) => async (p) => { const l = p.locator(sel).locator("visible=true").first(); if (await l.count()) await l.click({ timeout: 4000 }); };
const other = (c) => c.plate === "4444444" ? "1234567" : "4444444";   // a second car for a comparison, not the one the journey is on
const hand = (to) => async (p, c) => { await p.evaluate((h) => { location.hash = h; }, to(c)); await p.waitForTimeout(250); await p.waitForLoadState("load"); await p.waitForSelector("#chead .mini-plate, #out .msg:not([aria-busy]), #carsHead, #out .cmp-h", { timeout: 9000 }).catch(() => {}); };   // what the address bar does with a changed #
const isCar = (plate) => (m, c) => m.screen === "car" && m.carPlate === (plate || c.plate) || `expected the car ${plate || c.plate}, got screen ${m.screen} ${m.carPlate} ${m.msg.slice(0, 50)}`;
// the "keeps" journey: what is filled in, a page that tells what it did (the toast), and the page opened again
const KEEP = { nick: "הרכב של אמא", svcKm: 70500, cost: 940, note: "רפידות קדמיות", km: 71200, ins: day(380), fuel: "7.45" };
const KEEPS_ON = ["app-360", "web-390", "web-1280"];
const PNG1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";   // a photo of the policy (one pixel)
// what the page told during the step: the toasts it showed (it clears one after 2.2 s, sooner than a slow step ends) and the one on screen
const told = (p) => p.evaluate(() => [...(window.__toasts || []), (document.getElementById("toast") || {}).textContent || ""].filter((t, i, a) => t && a.indexOf(t) === i).join(" | "));
// a paste as the phone's own menu makes it (the page reads the whole text from the event), and what the plate field's line says
const paste = (sel, text) => async (p) => { await p.locator(sel).focus(); await p.evaluate(([sel, text]) => { const ev = new Event("paste", { bubbles: true, cancelable: true }); Object.defineProperty(ev, "clipboardData", { value: { getData: () => text } }); if (document.querySelector(sel).dispatchEvent(ev)) window.__pastedAsIs = text; }, [sel, text]); };
const lineSays = (p) => p.evaluate(() => (document.getElementById("inMsg") || {}).textContent || "");
const outText = (p) => p.evaluate(() => (document.getElementById("out") || {innerText: ""}).innerText.replace(/\s+/g, " ").trim());
// the nickname a saved car has in the stored list ("" when it has none or is not saved)
const nickOf = (p, plate) => p.evaluate((pl) => { try { return (JSON.parse(localStorage.getItem("savedVehicles") || "[]").find((x) => x.plate === pl) || {}).nick || ""; } catch { return "?"; } }, plate);
// opened again as a person opens it after closing it: the address without the screen (a car, a tab) it was on, so home
const reopen = async (p, c) => {
  if (c.reopen) return c.reopen(p, c);
  const u = new URL(p.url()); await p.goto(u.origin + u.pathname);
  await p.waitForSelector("#homeMark, #chead .mini-plate, #carsHead, #alertsHead", { state: "attached", timeout: 15000 });
  await p.addStyleTag({ content: "*{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}" });
};
// the model search: a question typed into it, then the models it lists with the price beside them, and the years of a model on its page (* the one on show)
const ask = (text) => async (p) => {
  await p.fill("#mq", ""); await p.fill("#mq", text);
  await p.waitForFunction(() => document.querySelector("#mres [data-mg]") && !/מחפשים|טוען/.test(document.getElementById("compareMsg").textContent), null, { timeout: 8000 }).catch(() => {});
};
const asked = (want) => async (m, c) => {
  const got = await c.page.evaluate(() => [...document.querySelectorAll("#mres [data-mg]")].map((x) => { const g = mGroups[+x.dataset.mg]; return normModel(g.model).replace("0", "O") + " " + String((x.querySelector("small").textContent.match(/([\d,]+)\s*₪/) || [])[1]).replace(/,000$/, ""); }).sort().join(", "));
  return got === want || `the search should list ${want || "nothing"}, got ${got || "nothing"}`;
};
// how the page reads the register's spelling of a maker and of a model
const NAMES = [["makeOf", "לקסוס ארהב\"", "לקסוס"], ["makeOf", "קיה ד. קוריאה", "קיה"], ["cleanModelName", "LAND ROVER P400", "P400"], ["cleanModelName", "LAND CRUISER", "LAND CRUISER"], ["niceModel", ".SIRION", "SIRION"], ["niceModel", "PICANT0", "PICANTO"], ["niceModel", "TIGGO8PRO", "TIGGO 8 PRO"], ["niceModel", "ZEEKR 001", "ZEEKR 001"]];
const named = (c) => c.page.evaluate((L) => L.map(([f, x, want]) => { const got = { makeOf, cleanModelName, niceModel }[f](x); return got === want ? "" : `${f} of ${x} should be ${want}, got ${got}`; }).filter(Boolean).join("; ") || true, NAMES).catch((e) => String(e.message).split("\n")[0]);
// the model search by names as people write them (24.12.2026): the register's spelling of maker and model, and what each search must list first. "וולוו"
// listed a Hyundai, "טסלה" and "צ'רי" nothing, and the buttons of the makers under the search did no better
const NAME_LIST = [["טויוטה", "COROLLA", 1998, YEAR], ["טויוטה", "COROLLA CROSS", 2021, YEAR], ["טויוטה", "HILUX", 1998, YEAR], ["לקסוס ארהב\"", "LEXUS LS400", 1996, 2000], ["יונדאי ד. קורי", "TUCSON", 2005, YEAR], ["יונדאי ד. קורי", "ELANTRA", 2001, YEAR], ["יונדאי ד. קורי", "SANTA FE", 2001, YEAR],
  ["קיה", "SPORTAGE", 1997, YEAR], ["קיה", "NIRO EV", 2019, 2024], ["סקודה", "OCTAVIA", 1998, YEAR], ["מזדה", "MAZDA 6", 2003, YEAR - 2], ["מזדה", "CX-6E", YEAR, YEAR], ["טסלה", "MODEL 3", 2020, YEAR], ["שברולט", "BOLT EUV", 2022, 2023], ["ג'י.אמ.", "VOLT", 2011, 2011],
  ["מיצובישי", "L200", 1998, 2023], ["מיצובישי", "ATTRAGE", 2013, 2021], ["סוזוקי", "SWIFT", 2001, YEAR], ["ניסאן", "QASHQAI", 2007, YEAR], ["פולקסווגן גרמנ", "TOUAREG", 2004, YEAR], ["פולקסווגן גרמנ", "GOLF", 1997, YEAR], ["רנו", "CLIO", 2002, YEAR], ["רנו", "קליאו 2 INR אוט'+כא\"", 1996, 1997],
  ["וולבו", "XC60", 2009, YEAR], ["ג'ילי", "GEOMETRY C", 2021, 2025], ["צ'רי", "TIGGO 7 PRO", 2022, YEAR], ["לנדרובר", "RANG ROVER SPOR", YEAR, YEAR], ["רובר", "R ROVER EVOQUE", 2011, 2025], ["הונדה", "HR-V", 1999, YEAR], ["דייהטסו", "YRV", 2001, 2006], ["סיאט", "ATECA", 2016, YEAR],
  ["ג'יפ", "RENEGADE", 2021, 2022], ["ג'יפ", "AVENGER", 2023, YEAR], ["ב מ וו", "318I", 1998, YEAR - 1], ["ב מ וו", "COOPER", 2001, YEAR], ["מיני", "COUNTRYMAN", 2024, YEAR], ["מרצדס בנץ", "C 180", 2011, YEAR], ["פורשה", "CAYENNE", 2005, YEAR], ["אף איי דבליו", "EHS7", 2024, YEAR]].map(([mk, md, y0, y1]) => [mk, md, y0, y1, 150, /HILUX|L200/.test(md) ? "תא כפול" : "פנאי-שטח", /EV$/.test(md) ? "e150" : "p150"]);
const SAID = [["וולוו", "וולבו XC60"], ["מאזדה", "מזדה 6|מזדה CX-6E"], ["ניסן", "ניסאן QASHQAI"], ["טסלה", "טסלה MODEL 3"], ["ג'ילי", "ג'ילי GEOMETRY C"], ["צרי", "צ'רי TIGGO 7 PRO"], ["הונגצ'י", "הונגצ'י EHS7"], ["סנטה פה", "יונדאי SANTA FE"], ["טוסאן", "יונדאי TUCSON"], ["ספורטאז'", "קיה SPORTAGE"],
  ["נירו חשמלי", "קיה NIRO EV"], ["מאזדה 6", "מזדה 6"], ["מיצובישי טריטון", "מיצובישי L200"], ["אטראז'", "מיצובישי ATTRAGE"], ["סוויפט", "סוזוקי SWIFT"], ["היילקס", "טויוטה HILUX"], ["קורולה 1.8", "טויוטה COROLLA"], ["ריינג' רובר ספורט", "לנדרובר RANGE ROVER SPORT"], ["איווק", "לנדרובר RANGE ROVER EVOQUE"], ["HRV", "הונדה HR V|הונדה HR-V"],
  ["אטקה", "סיאט ATECA"], ["ג'יפ רנגייד", "ג'יפ RENEGADE"], ["אוונג'ר", "ג'יפ AVENGER"], ["סדרה 3", "BMW 318I"], ["מיני", "מיני COOPER|מיני COUNTRYMAN"], ["סי קלאס", "מרצדס-בנץ C 180"], ["פורשה קאין", "פורשה CAYENNE"], ["בולט", "שברולט BOLT EUV"], ["טנדר", "טויוטה HILUX"], ["רכב 7 מקומות", ""], ["אני מחפש קורולה אמינה", "טויוטה COROLLA"], ["רכב נוח", ""]];
const firstModel = (p) => p.evaluate(() => mGroups.length ? mGroups[0].make + " " + mGroups[0].model : "");
const saidRight = async (p, c) => {
  c.bad = [];
  for (const [text, want] of SAID) {
    await p.evaluate((t) => { document.getElementById("mq").value = t; return runModelSearch(); }, text);
    const got = await firstModel(p); if (!want.split("|").includes(got)) c.bad.push(`"${text}" should list ${want || "nothing"} first, got ${got || "nothing"}`);
  }
};
const makersRight = async (p, c) => {
  c.bad = []; const clear = () => p.evaluate(() => { document.getElementById("mq").value = ""; mGroups = []; return runModelSearch(); });
  await clear(); const makers = await p.evaluate(() => [...document.querySelectorAll("#mquick [data-mtry]")].map((b) => b.dataset.mtry).filter((t) => MAKERS.includes(t))); if (makers.length < 6) c.bad.push(`only ${makers.length} makers under the search`);
  for (const mk of makers) {
    await clear(); await p.locator(`#mquick [data-mtry="${mk}"]`).first().click({ timeout: 4000 });
    const ok = await p.waitForFunction((m) => mGroups.length && [...document.querySelectorAll("#mres [data-mg] b")].every((b) => b.textContent.startsWith(m === "מאזדה" ? "מזדה" : m)), mk, { timeout: 4000 }).catch(() => null);
    if (!ok) c.bad.push(`the button ${mk} should list that maker's models, got ${await p.evaluate(() => mGroups.map((x) => x.make + " " + x.model).slice(0, 3).join(", ")) || "nothing"}`);
  }
};
const noneBad = (m, c) => c.bad.length ? c.bad.join("; ") : true;
// a model pressed stands as the first of two; "רק הנתונים של" opens it alone
const pickOnly = async (p) => { await tap("#mres [data-mg]")(p); await tap("#compareSheet [data-solo]")(p); await p.waitForSelector("#out .cmpx:not(.skl) [data-cy]", { timeout: 8000 }); };
const onYear = (want) => async (m, c) => {
  const got = await c.page.evaluate(() => [...document.querySelectorAll("#out [data-cy]")].map((x) => x.dataset.cy + (x.getAttribute("aria-pressed") === "true" ? "*" : "")).join(" "));
  return got === want || `the model's years should read ${want}, got ${got}`;
};
const JOURNEYS = [
  { name: "tour", steps: [
    ["home", null, (m, c) => m.screen === "home" && m.home && (c.state !== "empty" || m.intro) || (m.home ? "a first visit (no cars, no checks) should open with the example plate and how it works" : "home did not draw")],
    ["cars", nav("cars"), (m) => m.screen === "cars" || `cars tab: screen ${m.screen}`],
    ["alerts", nav("alerts"), (m) => m.screen === "alerts" || `alerts tab: screen ${m.screen}`],
    ["search", nav("search"), (m) => m.screen === "home" && m.home || `search tab: screen ${m.screen}`],
    ["settings", tap("#openSettings, #bnSet"), (m) => m.sheet === "settings" || "settings did not open"],
    ["settings-alerts", tap("#toAlerts"), (m) => m.screen === "alerts" && !m.sheet || `"על אילו רכבים" should open התראות, got ${m.screen} ${m.sheet}`],
    ["settings-2", async (p) => { await p.click('#bnav [data-nav="search"]'); await tap("#openSettings, #bnSet")(p); }, (m) => m.sheet === "settings" || "settings"],
    ["dark", tap('[data-theme-choice="dark"]'), (m) => m.sheet === "settings" || "theme"],
    ["settings-close", tap("#closeSettings"), (m) => !m.sheet && m.screen === "home" || "settings did not close back to home"],
    ["cars-dark", nav("cars"), (m) => m.screen === "cars" || "cars"],
  ] },
  { name: "check", steps: [
    ["check", check(), isCar()],
    ...["recalls", "buy", "file", "specs", "overview"].map((t) => [`tab-${t}`, async (p) => { const b = p.locator(`.tabs [data-tab=${t}]`); if (await b.count()) await b.click(); }, (m) => m.screen === "car" || "left the car on a tab"]),
    ["menu", tap("#chead [data-act=cmenu]"), (m) => m.screen === "car" || "menu"],
    ["menu-close", async (p) => p.keyboard.press("Escape"), (m) => m.screen === "car" || "menu close"],
    ["to-cars", nav("cars"), (m) => m.screen === "cars" || `cars: ${m.screen}`],
    ["back-to-car", back, isCar()],
    ["arrow", tap("#chead [data-act=back]"), (m) => m.screen === "home" && !m.carOn || `the car's back arrow should lead home, got ${m.screen}`],
  ] },
  // a tab opens at its first line, also when it is pressed from the middle of another one: the row of tabs sticks to the top, so to the browser it is already in place (25.12.2026)
  { name: "tab-start", steps: [
    ["check", check(), isCar()],
    ...[["from-below", ["specs", "buy", "file"]], ["and-again", ["specs"]]].map(([step, list]) => [step, async (p, c) => {   // a tab once in a step: one press, one event (analytics-flows)
      c.bad = [];
      for (const t of list) {
        const b = p.locator(`.tabs [data-tab=${t}]`); if (!(await b.count())) continue;
        await p.evaluate(() => window.scrollTo(0, 1500)); await p.waitForTimeout(150); await b.click(); await p.waitForTimeout(600);
        const r = await p.evaluate(() => { const e = document.querySelector(".tabs"), bar = parseFloat(getComputedStyle(e).top) || 0, y = scrollY; e.style.position = "static"; const at = e.getBoundingClientRect().top + y - bar; e.style.position = ""; return { y: Math.round(y), at: Math.round(Math.max(0, Math.min(at, document.documentElement.scrollHeight - innerHeight))), old: !URL.canParse }; });
        // Linux's build of the engine of iOS 15.4 loses count of its place when a long page becomes short, and every jump after that, also a plain scrollTo of the test, stops too high. There: not in the tab's middle
        if (ENGINE === "webkit" && r.old ? r.y > r.at + 3 : Math.abs(r.y - r.at) > 3) c.bad.push(`the tab ${t}, pressed from below, should open at its first line (${r.at}), and the page stands at ${r.y}`);
      }
    }, (m, c) => m.screen === "car" ? noneBad(m, c) : `the car should stay, got ${m.screen}`]),
  ] },
  // a car opened from the middle of a list, and Back: the list stands where it was left. In the app "התראות" came back at its top, and on the website
  // every list did, also a checked list of 50 cars, after each car that was opened from it (25.12.2026). A visit for each list: a list that is checked right after
  // other cars were opened waits for the minute's room at the ministry
  ...["cars", "alerts", "checked"].map((n) => ({ name: `list-place-${n}`, only: "many", steps: [
    n === "checked" ? [n, checkList, async (m, c) => { const k = await c.page.locator(LISTED).count(); return m.screen === "sub" && k === MANY.length || `the list of ${MANY.length} cars should be checked, got ${m.screen} with ${k} rows`; }]
      : [n, nav(n), (m) => m.screen === n || n],
    [`${n}-open`, async (p, c) => {
      c.left = await p.evaluate((sel) => { scrollTo(0, 260); const b = [...document.querySelectorAll(sel)].find((e) => { const r = e.getBoundingClientRect(); return r.width && r.top > 100 && r.bottom < innerHeight - 90; }), y = Math.round(scrollY); if (b) b.click(); return b ? y : -1; }, CARS_IN);
      c.old = ENGINE === "webkit" && await p.evaluate(() => !URL.canParse);   // Linux's build of that engine stops too high (see tab-start)
      await settle(p);
    }, (m, c) => c.left < 0 ? `no car to open in the middle of ${n}` : m.screen === "car" || `a car from the middle of ${n}: ${m.screen}`],
    [`${n}-back`, back, (m, c) => m.screen === (n === "checked" ? "sub" : n) && (Math.abs(m.y - c.left) < 40 || c.old && m.y < c.left) || `Back should lead to ${n} where it was left (${c.left}), got ${m.screen} at ${m.y}`],
  ] })),
  // Back from a check that is still on its way, or from the message that it failed: the screen it was started from comes back, where it was left, and the late
  // answer opens nothing over it. Until 25.12.2026 Back led home from every list, out of the website from the home page, and a car that was pressed in a checked
  // list opened by itself seconds
  // later. The saved cars were read today, so none of them is already in the page's memory, and each screen has a visit of its own for the same reason
  ...["search", "cars", "alerts", "checked"].map((n) => {
    const scr = { search: "home", checked: "sub" }[n] || n, stands = (m, c) => m.screen === scr && !m.loading && !m.msg && !m.carOn && (Math.abs(m.y - c.left) < 40 || c.old && m.y < c.left);
    // each press takes a car that was not pressed yet: the page keeps the answers it already has
    const press = async (p, c) => { const [y, got] = await p.evaluate(([sel, used]) => { const id = (e) => e.dataset.open || e.dataset.bulkcar || "a" + e.dataset.aitem; scrollTo(0, 160); const b = [...document.querySelectorAll(sel)].find((e) => e.getClientRects().length && !used.includes(id(e))), y = Math.round(scrollY), got = b && id(b); if (b) b.click(); return [b ? y : -1, got]; }, [CARS_IN, c.used || []]);
      c.left = y; c.used = [...(c.used || []), got];
      c.old = ENGINE === "webkit" && await p.evaluate(() => !URL.canParse); };   // as in list-place
    return { name: `slow-back-${n}`, only: "many", when: (c) => KEEPS_ON.includes(c.dev.id), ls: { savedVehicles: JSON.stringify(MANY.map((x) => ({ ...x, checked: Date.now() }))) }, steps: [
      n === "checked" ? [n, checkList, (m) => m.screen === "sub" || n]
        : [n, nav(n), (m) => m.screen === scr || n],
      [`${n}-slow`, async (p, c) => { c.net.hold = 1800; await press(p, c); c.mid = await p.waitForSelector("#skl", { state: "attached", timeout: 1500 }).then(() => p.waitForTimeout(500)).then(() => p.evaluate(() => !!document.querySelector("#skl")), () => false); await back(p, c); },
        (m, c) => c.left >= 0 && c.mid && stands(m, c) || `Back while a car pressed in ${n} is on its way (${c.mid}) should bring ${n} back where it was left (${c.left}), got ${m.screen} at ${m.y}${m.loading ? ", still loading" : ""}`],
      [`${n}-late`, async (p, c) => { await p.waitForTimeout(3200); c.net.hold = 0; }, (m, c) => stands(m, c) || `the late answer should open nothing over ${n}, got ${m.screen} ${m.carPlate || ""} at ${m.y}`],
      [`${n}-failed`, async (p, c) => { c.net.gov = "500"; await press(p, c); c.mid = await p.waitForSelector("#out .msg.edge", { timeout: 20000 }).then((e) => e.innerText(), () => ""); c.net.gov = ""; await back(p, c); },
        (m, c) => /לא עונים כרגע/.test(c.mid) && stands(m, c) || `Back from the message that a check failed ("${String(c.mid).slice(0, 40)}") should bring ${n} back where it was left (${c.left}), got ${m.screen} at ${m.y} "${m.msg.slice(0, 40)}"`],
    ] }; }),
  // the "+" in "הרכבים שלי": a clean, focused plate field, never the last car
  { name: "plus", steps: [
    ["check", check(), isCar()],
    ["to-cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["plus", tap("#out [data-act=addCar]"), (m) => m.screen === "home" && !m.carOn && m.home && (m.plateVal || "") === "" && m.focus === "plate" || `"+" should open an empty, focused plate field; got screen ${m.screen}, car ${m.carPlate || "none"}, field "${m.plateVal}", focus ${m.focus}`],
    ["check-2", check("4444444"), (m) => m.screen === "car" && m.carPlate === "4444444" && m.starOn && m.navCur === "cars" || `a car checked after "+" should be in הרכבים שלי (star ${m.starOn}, tab ${m.navCur}, screen ${m.screen} ${m.carPlate})`],
    ["arrow", tap("#chead [data-act=back]"), (m) => m.screen === "cars" && m.listed.includes("4444444") || `the arrow after "+" should return to הרכבים שלי with the new car, got ${m.screen} [${m.listed.join(",")}]`],
  ] },
  // "ביטול" on the snack bar after "+": the car is not kept, and the list stays as it was
  { name: "plus-undo", once: true, steps: [
    ["to-cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["plus", tap("#out [data-act=addCar]"), (m) => m.screen === "home" && m.focus === "plate" || `"+": ${m.screen}, focus ${m.focus}`],
    ["check", check("4444444"), (m) => m.screen === "car" && m.starOn && /נוסף/.test(m.snack) || `after "+" the car is saved and the snack bar offers ביטול (star ${m.starOn}, snack "${m.snack}")`],
    ["undo", tap("#snack [data-s=go]"), (m) => m.screen === "car" && m.carPlate === "4444444" && !m.starOn && !m.snack || `ביטול should leave the car page with the car not saved (star ${m.starOn}, snack "${m.snack}", ${m.screen})`],
    ["arrow", tap("#chead [data-act=back]"), (m) => m.screen === "cars" && !m.listed.includes("4444444") || `after ביטול the list should not have the car: ${m.screen} [${m.listed.join(",")}]`],
  ] },
  // "ביטול" after "+" when the car's file was opened in those seconds: the file goes too (a file belongs to a saved car)
  { name: "plus-undo-file", once: true, web: true, steps: [
    ["to-cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["plus", tap("#out [data-act=addCar]"), (m) => m.screen === "home" && m.focus === "plate" || `"+": ${m.screen}, focus ${m.focus}`],
    ["check", check("4444444"), (m) => m.screen === "car" && m.starOn && /נוסף/.test(m.snack) || `after "+" the car is saved and the snack bar offers ביטול (star ${m.starOn}, snack "${m.snack}")`],
    ["file", tap("#out [data-cf=mine]"), (m) => m.screen === "car" && m.tab === "file" && /נוסף/.test(m.snack) || `the file opened while the snack bar is up (tab ${m.tab}, snack "${m.snack}")`],
    ["undo", tap("#snack [data-s=go]"), async (m, c) => { const mark = await c.page.evaluate(() => { try { return (JSON.parse(localStorage.getItem("mine") || "{}") || {})["4444444"]; } catch { return "?"; } });
      return m.screen === "car" && !m.starOn && m.tab === "overview" && mark === undefined || `ביטול should take back the file opened since "+" too (star ${m.starOn}, tab ${m.tab}, mark ${mark})`; }],
  ] },
  // the iPhone's website, the first car saved: the sheet on putting לוחית on the home screen opens once, a tap beside it closes it, and
  // the page goes on (the other journeys start as a person who has seen it)
  { name: "home-sheet", only: "one", web: true, when: (c) => c.dev.ua === "phone", ls: { homeSheet: null }, steps: [
    ["check", check("4444444"), isCar("4444444")],
    ["save", async (p) => { await tap("#chead [data-act=save]")(p); await p.waitForSelector("#homeSheet", { state: "visible", timeout: 3000 }).catch(() => {}); },
      (m) => m.sheet === "homeSheet" && m.starOn || `the first car saved on an iPhone should open "לוחית במסך הבית" (sheet ${m.sheet}, star ${m.starOn})`],
    ["beside", async (p) => p.locator("#homeSheet").click({ position: { x: 20, y: 20 }, timeout: 4000 }), (m) => !m.sheet && m.screen === "car" || `a tap beside the sheet should close it, got ${m.sheet || "no sheet"} on ${m.screen}`],
    ["cars", nav("cars"), (m) => m.screen === "cars" && m.listed.includes("4444444") || `after the sheet הרכבים שלי should list the saved car, got ${m.screen} [${m.listed.join(",")}]`],
    ["once", async (p) => { await tap('#out [data-open="4444444"]')(p); await settle(p); await tap("#chead [data-act=save]")(p); await tap("#chead [data-act=save]")(p); await p.waitForTimeout(1500); },
      (m) => !m.sheet && m.starOn && m.carPlate === "4444444" || `the sheet opens once: the car saved again got ${m.sheet || "no sheet"} (star ${m.starOn}, ${m.screen} ${m.carPlate})`],
  ] },
  // "יש לכם כבר רכב? פתחו לו תיק" on home: the car checked next opens straight in its file, saved, and the line is gone
  { name: "file-door", when: (c) => c.state === "one", steps: [
    ["door", tap("#out [data-act=fileHome]"), (m) => m.screen === "home" && m.focus === "plate" || `the home file line should lead to the plate field, got ${m.screen}, focus ${m.focus}`],
    ["check", check("4444444"), (m) => m.screen === "car" && m.carPlate === "4444444" && m.tab === "file" && m.starOn || `a car checked from "פתחו לו תיק" should open in its file, saved (tab ${m.tab}, star ${m.starOn}, ${m.screen} ${m.carPlate})`],
    ["home", nav("search"), (m) => m.screen === "home" && !m.fileDoor || `home after opening a file: ${m.screen}, the file line ${m.fileDoor ? "still there" : "gone"}`],
  ] },
  { name: "saved", when: (c) => c.state !== "empty", steps: [
    ["cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["scroll", async (p) => { await p.evaluate(() => scrollTo(0, document.documentElement.scrollHeight)); await p.waitForTimeout(200); }, null],
    // the place to come back to is the list's position at the tap: Playwright's click first scrolls a card that is partly off screen
    // into view, so a position read before the click was off by the page's last screen (3.11: 37 px at 320 px once the footer grew a line).
    // The list stands at its end, and the daily check of another car may have taken a line off its row meanwhile: then the end is higher by that much (27.12.2026)
    ["open", async (p) => { await p.evaluate(() => document.addEventListener("click", () => { window.__y = Math.round(scrollY); window.__end = document.documentElement.scrollHeight; }, { capture: true, once: true }));
      const l = p.locator("#out [data-open]").locator("visible=true"); await l.nth((await l.count()) - 1).click({ timeout: 4000 }); }, (m) => m.screen === "car" || `opening a saved car: ${m.screen} ${m.msg.slice(0, 40)}`],
    ["arrow-back", tap("#chead [data-act=back]"), async (m, c) => { const [y0, less] = await c.page.evaluate(() => [window.__y, Math.max(0, window.__end - document.documentElement.scrollHeight)]); return m.screen === "cars" && (Math.abs(m.y - y0) < 30 || Math.abs(m.y - y0 + less) < 3) || `the arrow from a car opened in "הרכבים שלי" should return to the list where it was (y ${y0}), got ${m.screen} y ${m.y}`; }],
    ["alerts", nav("alerts"), (m) => m.screen === "alerts" || "alerts"],
    ["alerts-open", tapIf("#out [data-open]"), (m) => m.screen === "car" || m.screen === "alerts" || `a car in התראות: ${m.screen}`],
    ["home", nav("search"), (m) => m.screen === "home" || "home"],
    ["recent", tapIf("#out .rc, #out .hr-row"), (m) => m.screen === "car" || `a recent check / rail row should open the car, got ${m.screen}`],
    ["search-again", nav("search"), (m) => m.screen === "home" || `search tab from a car: ${m.screen}`],
  ] },
  { name: "compare", steps: [
    ["check", check(), isCar()],
    ["compare", tap("#out [data-act=compare]"), (m) => m.screen === "sub" || /compare/i.test(m.sheet || "") || `compare: ${m.screen} ${m.sheet}`],
    ["compare-back", back, (m, c) => m.screen === "car" && !m.sheet || `Back from compare should return to the car, got ${m.screen} ${m.sheet || ""}`],
  ] },
  // web: Escape on the compare picker does what its X does (back to the car, never a comparison of one car)
  { name: "compare-esc", web: true, steps: [
    ["check", check(), isCar()],
    ["compare", tap("#out [data-act=compare]"), (m) => /compare/i.test(m.sheet || "") || `compare: ${m.screen} ${m.sheet}`],
    ["escape", async (p) => p.keyboard.press("Escape"), (m, c) => m.screen === "car" && !m.sheet && m.carPlate === c.plate || `Escape on the compare picker should return to the car, got ${m.screen} ${m.sheet || ""}`],
  ] },
  { name: "tools", steps: [
    ["models", tap("#out [data-act=compareHome]"), (m) => /compare/i.test(m.sheet || "") || m.screen === "sub" || `חיפוש דגמים: ${m.screen} ${m.sheet}`],
    ["models-back", back, (m) => m.screen === "home" && !m.sheet || `Back from חיפוש דגמים: ${m.screen} ${m.sheet || ""}`],
    ["market", tap("#out [data-act=market]"), (m) => m.screen === "sub" || `שוק הרכב: ${m.screen}`],
    ["market-back", tap("#chead [data-act=toolBack]"), (m) => m.screen === "home" || `back from שוק הרכב: ${m.screen}`],
    ["bulk", tap("#out [data-act=bulk]"), (m) => m.screen === "sub" || `בדיקת כמה רכבים: ${m.screen}`],
    ["bulk-cars", nav("cars"), (m) => m.screen === "cars" || `cars from a tool: ${m.screen}`],
    ["bulk-search", nav("search"), (m) => m.screen === "home" || m.screen === "sub" || `search from cars after a tool: ${m.screen}`],
  ] },
  // the model search by words (23.12.2026): "היברידי" finds the hybrids that are not plugged in too, "פלאג אין" the plug-ins alone; a model the register
  // writes in two spellings is one row, at its newest year's price (until the end of March the year before counts too). Its page opens on the newest
  // year that people bought, the others stay among the years, and a year that has not begun is not offered yet
  { name: "models", once: true, gov: "models", steps: [
    ["open", async (p) => { await tap("#out [data-act=compareHome]")(p); await p.evaluate(async (rows) => { await loadModelIndex(); MODELIDX = buildModelIndex({ rows }); }, MODEL_LIST); }, (m, c) => /compare/i.test(m.sheet || "") ? named(c) : `חיפוש דגמים: ${m.screen} ${m.sheet}`],
    ["hybrid", ask("היברידי עד 200 אלף"), asked("COROLLA 140, OUTLANDER 195")],
    ["hybrid-budget", ask("היברידי עד 150 אלף"), asked("COROLLA 140")],
    ["plug-in", ask("פלאג אין עד 200 אלף"), asked("OUTLANDER 195")],
    ["plug-in-hybrid", ask("היברידי נטען עד 200 אלף"), asked("OUTLANDER 195")],
    ["one-model", ask("בנזין עד 100 אלף"), asked(new Date().getMonth() < 3 ? "PICANTO 50" : "PICANTO 62")],
    ["pick", pickOnly, onYear(`${YEAR}* ${YEAR - 1}`)],
    ["other-year", async (p) => { await p.click(`#out [data-cy="${YEAR - 1}"]`); await p.waitForFunction((y) => cmp.length === 1 && cmpYear(cmp[0]) === y && !document.querySelector("#out .cmpx.skl, #out .cmpx[aria-busy=true]"), YEAR - 1, { timeout: 8000 }); }, onYear(`${YEAR} ${YEAR - 1}*`)],
    ["pick-back", (p, c) => back(p, c), async (m, c) => /compare/i.test(m.sheet || "") && (await c.page.locator("#mres [data-mg]").count()) > 0 || `Back from a model should return to the list of models, got ${m.screen} ${m.sheet || ""}`],
    ["sold", async (p) => { await tap("#mduo [data-drop]")(p); await ask("סדאן עד 200 אלף")(p); await pickOnly(p); }, onYear(`${YEAR} ${YEAR - 1} ${YEAR - 2} ${YEAR - 3}*`)],
    ["sold-back", (p, c) => back(p, c), (m) => /compare/i.test(m.sheet || "") || `Back from a model should return to the list of models, got ${m.screen} ${m.sheet || ""}`],
    // Back first takes away what was typed, then the model that was picked, then the chooser itself
    ["models-close", async (p, c) => { for (let i = 0; i < 3 && await p.locator("#compareSheet").isVisible(); i++) { await back(p, c); await p.waitForTimeout(200); } }, (m) => m.screen === "home" && !m.sheet || `Back from חיפוש דגמים: ${m.screen} ${m.sheet || ""}`],
  ] },
  { name: "model-names", once: true, gov: "models", steps: [
    ["open", async (p) => { await tap("#out [data-act=compareHome]")(p); await p.evaluate(async (rows) => { await loadModelIndex(); MODELIDX = buildModelIndex({ rows }); }, NAME_LIST); }, (m) => /compare/i.test(m.sheet || "") || `חיפוש דגמים: ${m.screen} ${m.sheet}`],
    ["names", saidRight, noneBad],
    ["makers", makersRight, noneBad],
  ] },
  { name: "owner", only: "owner", steps: [
    ["check", check(), isCar()],
    ["file", async (p) => { const b = p.locator(".tabs [data-tab=file]"); if (await b.count()) await b.click(); }, (m) => m.screen === "car" || "file tab"],
    ["docs", tapIf("#chead [data-cf=road]"), (m) => m.screen === "car" || "documents"],
    ["docs-back", back, (m) => m.screen === "car" && !m.sheet || `Back should close the documents sheet first, got ${m.screen} ${m.sheet || ""}`],
  ] },
  // what a person fills in stays where they put it: a nickname, the car marked as theirs, a service, a km reading, an insurance policy
  // with its expiry, the look and the fuel settings, and in the app an alert kind and the car's alerts switched off. Then the page opens
  // again (reloaded here; on the emulator, c.reopen: the app goes to the background and is stopped, as a swipe in the recent apps does,
  // then started) and each of them must be back in its place, with nothing left loading
  // the inspection fake door with its switch on (strategy D5): the tap is read out, focus is not lost, and the list opens at stage 3 with the city field ready
  { name: "fake-door", only: "one", web: true, flags: { inspect_fake_door: true }, when: (c) => KEEPS_ON.includes(c.dev.id), steps: [
    ["check", async (p, c) => { await check()(p, c); await p.waitForTimeout(600); }, isCar()],
    ["door", async (p) => { const b = p.locator('[data-fd="result"]'); await b.scrollIntoViewIfNeeded(); await b.focus(); await b.click(); },
      async (m, c) => { const r = await c.page.evaluate(() => { const st = document.querySelector('.fd[data-place="result"] .fd-st'); const a = document.activeElement; return { st: st ? st.textContent : "", role: st && st.getAttribute("role"), focus: a && a.matches && a.matches("[data-fdgo]") }; });
        return /בקרוב/.test(r.st) && r.role === "status" && r.focus || `the fake door should say "בקרוב" in its status line and move focus to "לרשימת המכונים", got ${JSON.stringify(r)}`; }],
    ["to-list", tap("[data-fdgo]"), async (m, c) => { const r = await c.page.evaluate(() => ({ f: document.activeElement && document.activeElement.id, st: (document.querySelector(".bl-row.cur, .bchips [aria-pressed=true]") || {}).textContent })); return m.tab === "buy" && r.f === "inspCity" || `"לרשימת המכונים" should open the buy tab at stage 3 with the city field focused, got tab ${m.tab}, focus ${r.f}, stage ${r.st}`; }],
    ["door-buy", async (p) => { const b = p.locator('[data-fd="institutes"]'); await b.focus(); await b.click(); },
      async (m, c) => { const r = await c.page.evaluate(() => ({ st: (document.querySelector('.fd[data-place="institutes"] .fd-st') || {}).textContent || "", f: document.activeElement && document.activeElement.id })); return /בקרוב/.test(r.st) && r.f === "inspCity" || `the buy tab's door should say "בקרוב" and keep focus on the city field, got ${JSON.stringify(r)}`; }],
    ["pdf-free", async () => {}, async (m, c) => { const n = await c.page.evaluate(() => { try { reportBuild = true; const h = tabOverview(current) + tabBuy(current); return (h.match(/data-fd=/g) || []).length; } catch (e) { return "err " + e.message; } finally { reportBuild = false; } }); return n === 0 || `a report (reportBuild) must carry no fake door, found ${n}`; }],
  ] },
  { name: "keeps", only: "one", when: (c) => KEEPS_ON.includes(c.dev.id), steps: [
    ["check", check(), isCar()],
    ["nick", async (p) => { await p.click("#chead [data-act=cmenu]"); await p.click(".ch-menu [data-act=nickCar]"); await p.fill("#nickBar input", KEEP.nick); await p.press("#nickBar input", "Enter"); },
      async (m, c) => { const t = await told(c.page); return /הכינוי נשמר/.test(t) && m.screen === "car" || `a nickname typed and Enter should say it was saved, got "${t}" on ${m.screen}`; }],
    ["mine", async (p) => { await p.click("#chead [data-act=cmenu]"); await p.click(".ch-menu [data-act=mineMenu]"); }, (m) => m.screen === "car" && m.tab === "file" || `"הרכב בבעלותי" should open the car's file, got tab ${m.tab} on ${m.screen}`],
    ["service", async (p) => { await p.click(".cf-quick [data-cf=svc]"); await p.selectOption("#svcType", "בלמים"); await p.fill("#svcKm", String(KEEP.svcKm)); await p.fill("#svcCost", String(KEEP.cost)); await p.fill("#svcNote", KEEP.note); await p.click("[data-svc=save]"); },
      async (m, c) => { const t = await told(c.page); return /הטיפול נשמר/.test(t) || `saving a service should say so, got "${t}"`; }],
    ["km", async (p) => { await p.click(".cf-quick [data-cf=km]"); await p.fill("#kmVal", String(KEEP.km)); await p.click("[data-svc=km]"); },
      async (m, c) => { const t = await told(c.page); return /הק״מ נשמר/.test(t) || `saving a km reading should say so, got "${t}"`; }],
    ["policy", async (p) => { await p.click(".cf-quick [data-cf=doc]"); const [pick] = await Promise.all([p.waitForEvent("filechooser", { timeout: 5000 }), tap('[data-doc=add][data-cat="ביטוח"]')(p)]); await pick.setFiles({ name: "policy.png", mimeType: "image/png", buffer: Buffer.from(PNG1, "base64") }); await p.waitForSelector("#docList [data-docexp]", { state: "attached", timeout: 8000 }); },
      async (m, c) => { const t = await told(c.page); return /המסמך נשמר/.test(t) || `adding a policy should say it was saved, got "${t}"`; }],
    ["policy-date", async (p) => { await p.locator("#docList [data-docexp]").first().fill(KEEP.ins); await p.waitForTimeout(300); },
      async (m, c) => { const t = await told(c.page); return /בתוקף עד/.test(t) || `a policy's expiry should say it was saved, got "${t}"`; }],
    ["look", async (p) => { await p.click("#bnav [data-nav=search]"); await tap("#openSettings, #bnSet")(p); await p.click('[data-theme-choice="dark"]'); await p.click('[data-unit="kml"]'); await p.click("#fuelBox > summary"); await p.fill("#fuelPrice", KEEP.fuel); await p.locator("#fuelPrice").evaluate((e) => e.blur()); await p.click("#closeSettings"); },
      (m) => !m.sheet || `settings should close, got ${m.sheet}`],
    ["alerts", async (p, c) => { await nav("alerts")(p); if (!c.app) return; await p.click("#out details.akinds > summary"); await p.locator('#out [data-kind="service"]').uncheck(); await p.click('#out [data-bell="1234567"]'); },
      (m) => m.screen === "alerts" || `alerts: ${m.screen}`],
    ["reopen", reopen, (m) => !m.loading || `the page opened again is still loading on ${m.screen}`],
    ["cars-kept", nav("cars"), async (m, c) => { const t = await c.page.evaluate(() => [...document.querySelectorAll('#out [data-open="1234567"]')].map((e) => e.textContent).join(" ")); return m.screen === "cars" && t.includes(KEEP.nick) || `after opening again, הרכבים שלי should call the car "${KEEP.nick}", got "${t.replace(/\s+/g, " ").trim().slice(0, 80)}"`; }],
    ["car-kept", tap('#out [data-open="1234567"]'), async (m, c) => {
      const k = await c.page.evaluate(() => ({ nick: (document.querySelector("#out .id-nick") || {}).textContent || "", file: !!document.querySelector(".tabs [data-tab=file]"), dark: document.documentElement.dataset.theme }));
      const miss = [k.nick.includes(KEEP.nick) ? "" : `the nickname on the car page ("${k.nick}")`, k.file ? "" : "the file tab (the car is the user's)", k.dark === "dark" ? "" : `the dark look (${k.dark})`].filter(Boolean);
      return m.screen === "car" && !m.loading && !miss.length || `after opening again the car page lost ${miss.join(", ") || `its place (${m.screen}, loading ${m.loading})`}`; }],
    ["file-kept", async (p) => { await p.click(".tabs [data-tab=file]"); await p.waitForSelector("#docList [data-docexp]", { state: "attached", timeout: 8000 }).catch(() => {}); await p.waitForTimeout(400); }, async (m, c) => {
      const k = await c.page.evaluate(() => ({ hist: (document.getElementById("cfHist") || {}).textContent || "", exp: (document.querySelector("#docList [data-docexp]") || {}).value || "", reading: /קוראים את התאריך/.test((document.getElementById("docList") || {}).textContent || "") }));
      const miss = [/בלמים/.test(k.hist) ? "" : "the service", k.hist.includes(KEEP.cost.toLocaleString("he-IL")) ? "" : "its cost", k.hist.includes(KEEP.km.toLocaleString("he-IL")) ? "" : "the km reading", k.exp === KEEP.ins ? "" : `the policy's expiry (${k.exp || "none"})`, k.reading ? "a date still being read" : ""].filter(Boolean);
      return !miss.length || `after opening again the file lost ${miss.join(", ")}`; }],
    ["settings-kept", async (p) => { await nav("search")(p); await tap("#openSettings, #bnSet")(p); }, async (m, c) => {
      const k = await c.page.evaluate(() => ({ dark: (document.querySelector('[data-theme-choice="dark"]') || { getAttribute: () => "" }).getAttribute("aria-pressed"), kml: (document.querySelector('[data-unit="kml"]') || { getAttribute: () => "" }).getAttribute("aria-pressed"), fuel: (document.getElementById("fuelPrice") || {}).value }));
      const miss = [k.dark === "true" ? "" : "the dark look", k.kml === "true" ? "" : "km per litre", k.fuel === KEEP.fuel ? "" : `the petrol price (${k.fuel || "empty"})`].filter(Boolean);
      return m.sheet === "settings" && !miss.length || `after opening again settings lost ${miss.join(", ") || "its sheet"}`; }],
    ["alerts-kept", async (p) => { await p.click("#closeSettings"); await nav("alerts")(p); }, async (m, c) => {
      if (!c.app) return m.screen === "alerts" || `alerts: ${m.screen}`;
      const k = await c.page.evaluate(() => ({ kind: (document.querySelector('#out [data-kind="service"]') || {}).checked, bell: (document.querySelector('#out [data-bell="1234567"]') || { getAttribute: () => "" }).getAttribute("aria-checked") }));
      const miss = [k.kind === false ? "" : "the service reminders switched off", k.bell === "false" ? "" : "the car's alerts switched off"].filter(Boolean);
      return m.screen === "alerts" && !miss.length || `after opening again התראות lost ${miss.join(", ") || "its screen"}`; }],
  ] },
  // a page that stayed open for a week: what it says and what is drawn from it carry the day the ministry answered, not the day they are looked at. A finding said "נבדק היום",
  // and a picture or a PDF made then carried that day's date (28.12.2026)
  { name: "week-later", once: true, steps: [
    ["check", check("4444444"), isCar("4444444")],
    ["a-week", async (p) => { await p.evaluate(() => { window.dayRead = dmy(Date.now()); const D = Date, N = D.now.bind(D), W = 8 * 864e5; window.Date = class extends D { constructor(...a) { if (a.length) super(...a); else super(N() + W); } static now() { return N() + W; } };
        document.dispatchEvent(new Event("visibilitychange")); }); await p.waitForTimeout(400); },
      async (m, c) => { const t = await c.page.evaluate(() => document.querySelector("#out").textContent.replace(/\s+/g, " ")); return m.screen === "car" && !/נבדק היום|נבדק עכשיו/.test(t) || `a week later the page should not say that the car was checked today (${m.screen}, "${(/.{30}נבדק (?:היום|עכשיו).{20}/.exec(t) || [""])[0]}")`; }],
    ["picture", async (p) => { await p.evaluate(async () => { window.drawnWords = []; const T = CanvasRenderingContext2D.prototype.fillText; CanvasRenderingContext2D.prototype.fillText = function (t) { window.drawnWords.push(String(t)); return T.apply(this, arguments); }; await drawShareImage(current); CanvasRenderingContext2D.prototype.fillText = T; }); },
      async (m, c) => { const [w, then, now] = await c.page.evaluate(() => [window.drawnWords.join(" "), window.dayRead, dmy(Date.now())]); return w.includes(then) && !w.includes(now) || `the picture should carry the day of the check, ${then}, and not ${now}: "${w.slice(0, 300)}"`; }],
  ] },
  // the phone's share window opens once: a press that comes again while it is up saved the picture as well, or copied the words, as if there were no way to share. And a phone that
  // never tells that its window was closed gets another way later, not a dead button (28.12.2026)
  { name: "share-window", only: "one", web: true, when: (c) => KEEPS_ON.includes(c.dev.id), steps: [
    ["check", check("4444444"), isCar("4444444")],
    ["again", async (p) => { await p.evaluate(() => { const L = window.shareLog = { asked: 0, up: 0, saved: 0, opened: 0, copied: 0 }; navigator.canShare = () => true;
        navigator.share = () => { L.asked++; if (L.up) return Promise.reject(new DOMException("An earlier share has not yet completed.", "InvalidStateError")); L.up = 1; return new Promise(() => {}); };
        const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) L.saved++; else click.call(this); }; window.open = () => { L.opened++; return null; };
        if (navigator.clipboard) navigator.clipboard.writeText = async () => { L.copied++; }; });
        const b = p.locator("#out [data-act=share], #chead [data-act=share]").locator("visible=true").first(); await b.click(); await p.waitForTimeout(1100); await b.click(); await p.waitForTimeout(500); },
      async (m, c) => { const L = await c.page.evaluate(() => window.shareLog); return L.asked === 1 && !L.saved && !L.opened || `a second press while the share window is up should do nothing (${JSON.stringify(L)})`; }],
    ["much-later", async (p) => { await p.evaluate(() => { const N = performance.now.bind(performance); performance.now = () => N() + 9000; }); await p.locator("#out [data-act=share], #chead [data-act=share]").locator("visible=true").first().click(); await p.waitForTimeout(500); },
      async (m, c) => { const L = await c.page.evaluate(() => window.shareLog); return L.saved + L.opened > 0 || `a window that never told it was closed should not leave a dead button (${JSON.stringify(L)})`; }],
    ["words", async (p) => { await p.evaluate(async () => { const L = window.shareLog, say = () => (typeof sendText === "function" ? sendText : shareText)("לוחית", "לבדיקה", "ההודעה"); Object.assign(L, { asked: 0, up: 0, copied: 0 }); say(); await new Promise((r) => setTimeout(r, 600)); say(); await new Promise((r) => setTimeout(r, 300)); }); },
      async (m, c) => { const L = await c.page.evaluate(() => window.shareLog); return L.asked === 1 && !L.copied || `words shared twice should not be copied as well (${JSON.stringify(L)})`; }],
  ] },
  // two quick presses in the same place are one press: on שמירה they saved the car and took it out again, on the cross of a saved comparison they removed the next one as
  // well, and on a row that opens a screen the second one pressed whatever the new screen had put under the finger (28.12.2026)
  { name: "press-twice", only: "one", when: (c) => KEEPS_ON.includes(c.dev.id), ls: { savedCompares: JSON.stringify([1, 2, 3].map((n) => ({ name: `השוואה ${n}`, items: [{ plate: "1234567" }, { plate: "4444444" }], at: Date.now() - n * 1000 }))) }, steps: [
    ["check", check("4444444"), (m) => m.screen === "car" && m.carPlate === "4444444" && !m.starOn || `4444444 should open unsaved (star ${m.starOn}, ${m.screen} ${m.carPlate})`],
    ["save", twice("#chead [data-act=save]"), async (m, c) => { const n = await c.page.evaluate(() => JSON.parse(localStorage.getItem("savedVehicles") || "[]").filter((s) => s.plate === "4444444").length); return m.starOn && n === 1 || `two quick presses on שמירה should keep the car (star ${m.starOn}, kept ${n}, snack "${m.snack}")`; }],
    ["remove-one", async (p, c) => { await nav("search")(p); await p.waitForTimeout(300); await twice("#out [data-delcmp]")(p); }, async (m, c) => { const n = await c.page.evaluate(() => JSON.parse(localStorage.getItem("savedCompares") || "[]").length); return n === 2 || `two quick presses on a cross should remove one saved comparison of three, ${n} are left`; }],
    ["open-one", twice("#out [data-act=compareHome]"), async (m, c) => { const [open, n] = await c.page.evaluate(() => [!document.querySelector("#compareSheet").hidden, (typeof mPick === "undefined" ? 0 : mPick.length) + cmp.length]); return open && !n || `two quick presses on השוואת דגמים should open the picker with nothing picked (open ${open}, picked ${n})`; }],
  ] },
  // a car taken out of הרכבים שלי: the snack bar offers ביטול, which puts it back with its nickname; taken out with the star and saved again,
  // it gets its nickname back too (exploratory walks 23.11-21.12: "the nickname is gone, while the service I logged is still in the file")
  { name: "unsave-keeps", only: "many", when: (c) => KEEPS_ON.includes(c.dev.id), steps: [
    ["check", check("4444444"), (m) => m.screen === "car" && m.carPlate === "4444444" && m.starOn || `4444444 should open saved (star ${m.starOn}, ${m.screen} ${m.carPlate})`],
    ["remove", async (p) => { await p.click("#chead [data-act=cmenu]"); await p.click(".ch-menu [data-act=unsaveCar]"); },
      (m) => m.screen === "car" && !m.starOn && /הוסר/.test(m.snack) || `removing from the menu should offer ביטול (star ${m.starOn}, snack "${m.snack}")`],
    ["undo", tap("#snack [data-s=go]"), async (m, c) => { const n = await nickOf(c.page, "4444444"); return m.starOn && /^הרכב של העבודה/.test(n) && !m.snack || `ביטול should put the car back with its nickname (star ${m.starOn}, nickname "${n}", snack "${m.snack}")`; }],
    ["star-off", tap("#chead [data-act=save]"), (m) => !m.starOn && /הוסר/.test(m.snack) || `the star should take the car out and offer ביטול (star ${m.starOn}, snack "${m.snack}")`],
    ["star-on", tap("#chead [data-act=save]"), async (m, c) => { const n = await nickOf(c.page, "4444444"); return m.starOn && /^הרכב של העבודה/.test(n) || `saved again, the car should get its nickname back (star ${m.starOn}, nickname "${n}")`; }],
  ] },
  // an alert opens the car it shows, also while the daily check of the saved cars changes their list behind it: the press read the list anew by the alert's number,
  // and opened another car, or nothing (25.12.2026)
  { name: "alert-press", only: "many", when: (c) => KEEPS_ON.includes(c.dev.id), steps: [
    ["alerts", nav("alerts"), (m) => m.screen === "alerts" || "alerts"],
    ["press", async (p, c) => { c.want = await p.evaluate(() => { const plate = (e) => e.querySelector(".mini-plate").textContent.replace(/\D/g, ""), L = [...document.querySelectorAll("#out .aitem")].filter((e) => !/יומן/.test(e.querySelector("[data-aitem]").textContent)), last = L[L.length - 1], want = plate(last), first = plate(L[0]);
        localStorage.setItem("savedVehicles", JSON.stringify(JSON.parse(localStorage.getItem("savedVehicles")).filter((s) => s.plate !== first || first === want))); last.querySelector("[data-aitem]").click(); return want; }); await settle(p); },
      (m, c) => m.screen === "car" && m.carPlate === c.want || `the alert of ${c.want} should open that car, got ${m.screen} ${m.carPlate || ""}`],
  ] },
  // an answer that comes late opens nothing over the screen the visitor went on to. Until 26.12.2026 the market page came up by itself over the home page after a Back, and
  // a saved comparison over the list or the car that was opened meanwhile
  { name: "late-answers", only: "many", when: (c) => KEEPS_ON.includes(c.dev.id), ls: { savedCompares: JSON.stringify([{ name: "שני רכבים", items: [{ plate: "1234567" }, { plate: "4444444" }], at: Date.now() }]), savedVehicles: JSON.stringify(MANY.map((x) => ({ ...x, checked: Date.now() }))) }, steps: [
    ["market-left", async (p, c) => { await p.route(/\/market\.json/, (r) => new Promise((ok) => setTimeout(ok, 1000)).then(() => r.fallback()).catch(() => {})); await tap("#out [data-act=market]")(p); await p.waitForTimeout(300); c.mid = await p.evaluate(() => document.body.dataset.screen); await back(p, c); await p.waitForTimeout(2600); },
      (m, c) => c.mid === "sub" && m.screen === "home" && m.home || `the market page that came late should not open over the home page, got ${c.mid}, and then ${m.screen}`],
    ["market", async (p) => { await tap("#out [data-act=market]")(p); await p.waitForSelector("#out #mkSel", { timeout: 9000 }).catch(() => {}); }, async (m, c) => m.screen === "sub" && await c.page.locator("#out #mkSel").count() > 0 || `the market page should open for someone who waits for it, got ${m.screen}`],
    ["compare-left", async (p, c) => { await nav("search")(p); c.net.hold = 1200; await tap("#out [data-loadcmp]")(p); await p.waitForTimeout(300); await nav("cars")(p); await p.waitForTimeout(5200); c.net.hold = 0; },
      (m) => m.screen === "cars" || `a saved comparison that came late should not open over הרכבים שלי, got ${m.screen}`],
    ["compare", async (p) => { await nav("search")(p); await tap("#out [data-loadcmp]")(p); await p.waitForSelector(".cmp-h ~ .cmp-h, .cmpx", { timeout: 15000 }).catch(() => {}); }, async (m, c) => m.screen === "sub" && await c.page.evaluate(() => cmp.length) === 2 || `a saved comparison should open for someone who waits for it, got ${m.screen}`],
  ] },
  // the ministry's list by plate holds a car only months after the importer's letter: with nothing urgent the alerts screen never reads as "all fine",
  // and a saved car whose model has a recall that list cannot answer for is told so in amber, uncounted on the bar (audit 24.12.2026)
  { name: "recall-words", only: "one", when: (c) => KEEPS_ON.includes(c.dev.id), ls: { savedVehicles: JSON.stringify([{ ...S1, plate: "4444444", title: "מרצדס בנץ GLE", tokef: day(200), checked: Date.now(), pend: [] }]) }, steps: [
    ["nothing-urgent", nav("alerts"), async (m, c) => { const t = await outText(c.page); return /אין התראות כרגע/.test(t) && /לא נמצא ריקול פתוח/.test(t) && !/הכול תקין/.test(t) || `the alerts screen should say that nothing is urgent, not that all is fine: "${t.slice(0, 160)}"`; }],
    ["amber-in-cars", async (p, c) => { await p.evaluate(() => { const l = JSON.parse(localStorage.getItem("savedVehicles")); l[0].pend = [[99999, new Date().getFullYear()]]; localStorage.setItem("savedVehicles", JSON.stringify(l)); }); await nav("cars")(p, c); },
      async (m, c) => { const t = await c.page.evaluate(() => (document.querySelector("#out .cc-l.warn") || {}).textContent || ""); return /ייתכן ריקול חדש לדגם/.test(t) || `the saved car's card should say in amber that its model may have a new recall, it says "${t}"`; }],
    ["amber-in-alerts", nav("alerts"), async (m, c) => { const [t, bad, badge] = await c.page.evaluate(() => [(document.querySelector("#out .aitem .cc-l.warn") || {}).textContent || "", document.querySelectorAll("#out .aitem .cc-l.bad").length, !(document.getElementById("bnBadge") || {hidden: true}).hidden]); return /ייתכן ריקול חדש לדגם/.test(t) && !bad && !badge || `the alerts screen should tell it in amber and not count it on the bar (amber "${t.slice(0, 80)}", red ${bad}, badge ${badge})`; }],
    ["its-recalls", tap("#out [data-aitem]:has(.cc-l.warn)"), (m) => m.screen === "car" && m.carPlate === "4444444" || `the item should open its car (${m.screen} ${m.carPlate})`],
    // a recall of last year that the list does not hold is not a new one, and the home page counts what the bell counts (data, 25.12.2026)
    ["not-new", async (p, c) => { await p.evaluate(() => { catMetaV = { ...(catMetaV || {}), recIn: [1] }; const l = JSON.parse(localStorage.getItem("savedVehicles")); l[0].pend = [[2, new Date().getFullYear() - 1]]; localStorage.setItem("savedVehicles", JSON.stringify(l)); }); await nav("cars")(p, c); },
      async (m, c) => { const t = await c.page.evaluate(() => (document.querySelector("#out .cc-l.warn") || {}).textContent || ""); return /ייתכן ריקול לדגם/.test(t) || `a recall of last year should not be called new, the card says "${t}"`; }],
    ["not-new-home", nav("search"), async (m, c) => { const [card, rail] = await c.page.evaluate(() => [(document.querySelector("#out .attn") || {}).textContent || "", [...document.querySelectorAll(".hrail .hr-row small")].filter((e) => e.getClientRects().length).map((e) => e.textContent).join(" | ")]); return !card && (!rail || /ייתכן ריקול לדגם/.test(rail)) || `the home page should count no alert, and its list should say the same as "הרכבים שלי" (card "${card.slice(0, 80)}", list "${rail}")`; }],
  ] },
  { name: "offline", once: true, steps: [
    ["go-offline", async (p, c) => { c.net.offline = true; await c.ctx.setOffline(true); }, null],
    // a car not looked up in this session (one checked earlier is kept in memory and is shown, rightly, without the network)
    ["check", check("4444444"), (m) => /אין חיבור לאינטרנט/.test(m.msg) && !m.loading || `offline check should say there is no connection, got "${m.msg.slice(0, 60)}" on ${m.screen}`],
    // the daily check of the saved cars ends behind the message, and must not draw the home page over it (23.12.2026: it did, now and then)
    ["behind", async (p) => p.evaluate(() => refreshView()), (m) => /אין חיבור לאינטרנט/.test(m.msg) || `the saved cars' check that ended behind the message should leave it there, got "${m.msg.slice(0, 60)}" on ${m.screen}`],
    ["cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["search", nav("search"), (m) => m.screen === "home" && !/אין חיבור/.test(m.msg) || `search after an offline error: ${m.screen} "${m.msg.slice(0, 40)}"`],
    ["online", async (p, c) => { c.net.offline = false; await c.ctx.setOffline(false); }, null],
    ["check-again", check("4444444"), isCar("4444444")],
  ] },
  { name: "registry-500", once: true, gov: "500", steps: [
    ["check", check(), (m) => m.msg.length > 10 && !m.loading || `a registry error should show a message, got "${m.msg}" on ${m.screen}`],
    ["alerts", nav("alerts"), (m) => m.screen === "alerts" || "alerts"],
  ] },
  // a slow registry: the slow note shows, and leaving mid-check leaves nothing half-done behind
  { name: "slow-leave", once: true, gov: "slow", steps: [
    ["check", async (p, c) => { await p.click('#bnav [data-nav="search"]').catch(() => {}); await p.fill("#plate", c.plate); await p.press("#plate", "Enter"); await p.waitForTimeout(5600); }, (m) => m.loading || `a slow check should still show its progress, got ${m.screen} "${m.msg.slice(0, 40)}"`],
    ["behind", async (p) => p.evaluate(() => refreshView()), (m) => m.loading && !m.home || `the saved cars' check that ended behind a slow check should leave its progress there, got ${m.screen}${m.home ? ", the home page drawn over it" : ""} "${m.msg.slice(0, 40)}"`],
    ["cars", nav("cars"), (m) => m.screen === "cars" && !m.loading || `leaving a slow check for הרכבים שלי: ${m.screen}, loading ${m.loading}`],
    ["search", nav("search"), (m) => m.screen === "home" && !m.loading && m.home || `back to search after leaving a slow check: ${m.screen}, loading ${m.loading}`],
  ] },
  // web: the browser's Back walks back through the screens and never needs a dead press
  { name: "back-chain", web: true, steps: [
    ["check", check(), isCar()],
    ["specs", tap(".tabs [data-tab=specs]"), (m) => m.screen === "car" || "specs"],
    ["cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["back-1", back, (m) => m.screen === "car" || `Back from cars: ${m.screen}`],
    ["back-2", back, (m) => m.screen === "car" || m.screen === "home" || `Back from specs: ${m.screen}`],
    ["back-3", back, (m) => m.screen === "home" || m.screen === "car" || `Back: ${m.screen}`],
  ] },
  // web: a car opened by a link is where the visit began. Back leaves to the page the link was on, also after a step inside it (a tab, a menu closed by
  // hand), and not to a home page the visitor has not seen (24.12.2026)
  { name: "from-link", web: true, once: true, steps: [
    ["back-out", async (p, c) => {
      c.bad = []; const page = new URL("/privacy.html", p.url()).href;
      const arrive = async () => { await p.goto(page); await p.evaluate(() => { const a = document.createElement("a"); a.href = "/?plate=4444444&s=wa"; document.body.append(a); a.click(); }); await p.waitForURL(/plate=4444444/); await settle(p); };
      const leaves = async (when) => { await back(p, c); await p.waitForTimeout(400); if (!/\/privacy\.html$/.test(p.url())) c.bad.push(`${when}, Back should leave to the page the link was on, got ${new URL(p.url()).pathname} on ${await p.evaluate(() => document.body.dataset.screen).catch(() => "?")}`); };
      await arrive(); await leaves("nothing touched");
      await arrive(); await tap(".tabs [data-tab=specs]")(p); await back(p, c); await p.waitForTimeout(300);
      const at = await p.evaluate(() => `${document.body.dataset.screen} ${currentTab}`).catch(() => "another page"); if (at !== "car overview") c.bad.push(`Back from a tab should lead to the car's overview, got ${at}`);
      await leaves("after a tab");
      await arrive(); await tap("#chead [data-act=cmenu]")(p); await p.keyboard.press("Escape"); await p.waitForTimeout(300); await leaves("after a menu closed by hand");
      // a small sheet that a line of the menu opens: Back closes it and the car stays. It had left the site (28.12.2026)
      await arrive(); if (await p.getAttribute("#chead [data-act=save]", "aria-pressed") !== "true") { await tap("#chead [data-act=save]")(p); await p.waitForTimeout(500); }
      await tap("#chead [data-act=cmenu]")(p); await tap(".ch-menu [data-act=nickCar]")(p); await p.waitForSelector("#miniSheet:not([hidden])", { timeout: 3000 }); await p.waitForTimeout(300); await back(p, c); await p.waitForTimeout(300);
      const kept = await p.evaluate(() => `${document.body.dataset.screen} ${document.querySelector("#miniSheet").hidden ? "closed" : "open"}`).catch(() => "another page"); if (kept !== "car closed") c.bad.push(`Back from the form of a car's name should close it and keep the car, got ${kept}`); else await leaves("after a small sheet");
      // from the car to another page of ours and back. An older Safari then sends a popstate of its own, on the same entry: nobody stepped back, the car stays (25.12.2026)
      await arrive(); await p.evaluate(() => { const a = document.createElement("a"); a.href = "/terms/"; document.body.append(a); a.click(); }); await p.waitForURL(/\/terms\//); await p.goBack(); await settle(p);
      await p.evaluate(() => window.__pops || dispatchEvent(new PopStateEvent("popstate", {state: history.state}))); await p.waitForTimeout(400);   // the engine of iOS 15.4 has sent its own already
      const on = await p.evaluate(() => `${document.body.dataset.screen} ${currentTab}`).catch(() => "another page"); if (on !== "car overview") c.bad.push(`back from the terms page the car should stand, got ${on}`); else await leaves("after the terms page and back");
      await arrive();
    }, (m, c) => m.screen === "car" && m.carPlate === "4444444" ? noneBad(m, c) : `the link should open 4444444, got ${m.screen} ${m.carPlate}`],
  ] },
  // web: "הרכבים שלי" and "התראות" have their own address and tab title, so a reload or a bookmark opens them again; Back still leads home
  { name: "reload", web: true, steps: [
    ["cars", nav("cars"), (m) => m.screen === "cars" && /#cars$/.test(m.url) && m.docTitle.startsWith("הרכבים שלי") || `הרכבים שלי should have its own address and title, got ${m.url} "${m.docTitle}"`],
    ["reload-cars", async (p) => { await p.reload(); await p.waitForSelector("#carsHead", { timeout: 8000 }); }, (m) => m.screen === "cars" || `a reload of הרכבים שלי should keep it, got ${m.screen}`],
    ["alerts", nav("alerts"), (m) => m.screen === "alerts" && /#alerts$/.test(m.url) && m.docTitle.startsWith("התראות") || `התראות should have its own address and title, got ${m.url} "${m.docTitle}"`],
    ["reload-alerts", async (p) => { await p.reload(); await p.waitForSelector("#alertsHead", { timeout: 8000 }); }, (m) => m.screen === "alerts" || `a reload of התראות should keep it, got ${m.screen}`],
    ["back", back, (m) => m.screen === "home" && m.home || `Back after a reload of התראות should lead home, got ${m.screen}`],
  ] },
  // web: the address is that of the screen. The home page's kept the last car's number, and a reload opened that car again; a comparison has its own
  // (#compare=…, never sent to a server), so a reload, or a tab the phone had put to sleep, opens it again and not the car it began with (audit 24.12.2026)
  { name: "address", web: true, steps: [
    ["check", check(), isCar()],
    ["home", async (p) => { await nav("search")(p); await p.waitForTimeout(250); }, (m) => m.screen === "home" && !/\d{5}/.test(m.url) || `the home page's address should hold no car's number, got ${m.url}`],
    ["reload-home", async (p) => { await p.reload(); await p.waitForSelector("#homeMark", { state: "attached", timeout: 8000 }); }, (m) => m.screen === "home" && m.home || `a reload of the home page should keep it, got ${m.screen} ${m.carPlate}`],
    ["check-again", check(), isCar()],
    ["compare", async (p, c) => { await p.evaluate((l) => window.loadCompareLink(l), `${c.plate},${other(c)}`); await p.waitForTimeout(300); }, (m, c) => m.screen === "sub" && m.url.endsWith(`#compare=${c.plate},${other(c)}`) || `a comparison should have its own address, got ${m.url} on ${m.screen}`],
    ["reload-compare", async (p) => { await p.reload(); await p.waitForSelector("#out .cmpx:not(.skl) .cmp-h .cmp-c ~ .cmp-c [data-cmpcar]", { timeout: 15000 }).catch(() => {}); }, async (m, c) => { const n = await c.page.evaluate(() => document.querySelectorAll("#out .cmpx:not(.skl) .cmp-h [data-cmpcar]").length); return m.screen === "sub" && n === 2 || `a reload of a comparison should open both cars again, got ${m.screen} with ${n}`; }],
    ["back", back, (m) => m.screen === "home" && m.home && !/compare/.test(m.url) || `Back from a comparison opened by its address should lead to a bare home page, got ${m.screen} ${m.url}`],
  ] },
  // web: a comparison that began on a car page gives the address back to that car
  { name: "address-car", web: true, once: true, steps: [
    ["check", check(), isCar()],
    ["compare", async (p, c) => { await p.evaluate((l) => window.loadCompareLink(l), `${c.plate},${other(c)}`); await p.waitForTimeout(300); }, (m) => m.screen === "sub" && /#compare=/.test(m.url) || `a comparison should have its own address, got ${m.url} on ${m.screen}`],
    ["one-left", async (p) => { await p.locator("#out [data-rm]").last().click(); await p.waitForTimeout(150); }, (m, c) => m.screen === "sub" && m.url.endsWith("#" + c.plate) || `a comparison with one car left should have that car's address, got ${m.url}`],
    ["back", back, (m, c) => m.screen === "car" && m.url.endsWith("#" + c.plate) || `Back should return to the car and its address, got ${m.screen} ${m.url}`],
    ["reload", async (p) => { await p.reload(); await settle(p); }, isCar()],
  ] },
  // web: the address says what is on the screen also after a Back that only closed a sheet, or led from a tab to the overview. Such a Back lands on the home page's entry: until
  // 26.12.2026 a reload after it opened the home page, and not the comparison, or הרכבים שלי, that was on the screen
  { name: "address-back", web: true, once: true, steps: [
    ["check", check(), isCar()],
    ["tab", tap(".tabs [data-tab=specs]"), (m) => m.screen === "car" || "specs"],
    ["tab-back", back, (m, c) => m.screen === "car" && m.tab === "overview" && m.url.endsWith("#" + c.plate) || `Back from a tab should leave the car and its address, got ${m.screen} ${m.tab} ${m.url}`],
    ["settings", async (p) => { await p.evaluate(() => { document.getElementById("settings").hidden = false; }); await p.waitForTimeout(200); }, (m) => m.sheet === "settings" || "settings"],
    ["settings-back", back, (m, c) => m.screen === "car" && !m.sheet && m.url.endsWith("#" + c.plate) || `Back from the settings should leave the car and its address, got ${m.screen} ${m.sheet || ""} ${m.url}`],
    ["reload", async (p) => { await p.reload(); await settle(p); }, isCar()],
    ["cars", nav("cars"), (m) => m.screen === "cars" && /#cars$/.test(m.url) || `cars ${m.url}`],
    ["cars-settings", async (p, c) => { await p.evaluate(() => { document.getElementById("settings").hidden = false; }); await p.waitForTimeout(200); await back(p, c); }, (m) => m.screen === "cars" && !m.sheet && /#cars$/.test(m.url) || `Back from the settings should leave הרכבים שלי and its address, got ${m.screen} ${m.sheet || ""} ${m.url}`],
  ] },
  // web: the address changed by hand while לוחית is open (another car's number, a screen of ours, a word that is nothing): what it names opens, and the address
  // says what is on the screen. Until 25.12.2026 the first car stayed, or the home page came, under the other car's number
  { name: "address-hand", web: true, once: true, steps: [
    ["check", check(), isCar()],
    ["other-car", hand((c) => other(c)), (m, c) => m.screen === "car" && m.carPlate === other(c) && m.url.endsWith("#" + other(c)) || `another car's number in the address should open it, got ${m.screen} ${m.carPlate} ${m.url}`],
    ["other-tab", tap(".tabs [data-tab=specs]"), (m) => m.screen === "car" || "specs"],
    ["first-again", hand((c) => c.plate), (m, c) => m.screen === "car" && m.carPlate === c.plate && m.url.endsWith("#" + c.plate) || `from a third tab the address should open the first car again, got ${m.screen} ${m.carPlate} ${m.url}`],
    ["a-word", hand(() => "abc"), (m, c) => m.screen === "car" && m.carPlate === c.plate && m.url.endsWith("#" + c.plate) || `a word that is nothing of ours should leave the car and its address, got ${m.screen} ${m.carPlate} ${m.url}`],
    ["my-cars", hand(() => "cars"), (m) => m.screen === "cars" && /#cars$/.test(m.url) || `#cars in the address should open הרכבים שלי, got ${m.screen} ${m.url}`],
    ["compare", hand((c) => `compare=${c.plate},${other(c)}`), async (m, c) => { await c.page.waitForSelector("#out .cmpx:not(.skl) .cmp-h .cmp-c ~ .cmp-c [data-cmpcar]", { timeout: 15000 }).catch(() => {}); const n = await c.page.evaluate(() => document.querySelectorAll("#out .cmpx:not(.skl) .cmp-h [data-cmpcar]").length); return n === 2 || `a comparison in the address should open both cars, got ${m.screen} with ${n}`; }],
  ] },
  // a tablet turned on its side (and back) while on a car page
  { name: "rotate", when: (c) => c.dev.w >= 600 && c.dev.w < 1100, steps: [
    ["check", check(), isCar()],
    ["turn", async (p, c) => { await p.setViewportSize({ width: c.dev.h, height: c.dev.w }); }, (m) => m.screen === "car" || "rotate"],
    ["cars", nav("cars"), (m) => m.screen === "cars" || "cars"],
    ["turn-back", async (p, c) => { await p.setViewportSize({ width: c.dev.w, height: c.dev.h }); }, (m) => m.screen === "cars" || "rotate back"],
  ] },
  // app: the ways the app hands the page something (here the browser stands in for MainActivity; app-real.cjs sends the same through
  // Android on an emulator): a tapped alert opens its car on the tab its kind belongs to, the launcher shortcuts, an ad shared into the
  // app (its price, mileage and phone number are not the plate), the voice search, an update offer
  // (in the owner's state: 1234567 is the user's own car, with its file; 4444444 is someone else's car the user follows)
  { name: "from-app", app: true, only: "owner", steps: [
    ["alert-recall", async (p) => { await p.evaluate(() => window.openAlert("1234567", "recall")); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "1234567" && m.tab === "recalls" || `a tapped recall alert should open 1234567 on its recalls tab, got ${m.screen} ${m.carPlate} tab ${m.tab}`],
    ["alert-test", async (p) => { await p.evaluate(() => window.openAlert("1234567", "test")); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "1234567" && m.tab === "file" || `a tapped test alert should open the user's own car in its file, got ${m.screen} ${m.carPlate} tab ${m.tab}`],
    ["alert-test-other", async (p) => { await p.evaluate(() => window.openAlert("4444444", "test")); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "4444444" && m.tab === "overview" || `a tapped test alert of a car without a file should open its overview, got ${m.screen} ${m.carPlate} tab ${m.tab}`],
    ["alert-owner", async (p) => { await p.evaluate(() => window.openAlert("1234567", "owner")); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "1234567" && m.tab === "overview" || `a tapped owner alert should open 1234567 on its overview, got ${m.screen} ${m.carPlate} tab ${m.tab}`],
    ["shortcut-saved", (p) => p.evaluate(() => window.appAction("saved")), (m) => m.screen === "cars" && !m.sheet || `the shortcut הרכבים שלי should open הרכבים שלי, got ${m.screen} ${m.sheet || ""}`],
    ["shortcut-compare", (p) => p.evaluate(() => window.appAction("compare")), (m) => /compare/i.test(m.sheet || "") || m.screen === "sub" || `the shortcut השוואה should open the comparison, got ${m.screen} ${m.sheet || ""}`],
    ["compare-back", back, (m) => !/compare/i.test(m.sheet || "") && m.screen !== "sub" || `Back should close the comparison the shortcut opened, got ${m.screen} ${m.sheet || ""}`],
    ["compare-link", async (p) => { await p.evaluate(() => window.loadCompareLink("1234567,4444444")); await p.waitForTimeout(600); }, (m) => m.screen === "sub" || `a luchit.app comparison link should open the comparison of both cars, got ${m.screen} ${m.sheet || ""}`],
    ["compare-link-back", back, (m) => m.screen !== "sub" || `Back should leave the comparison a link opened, got ${m.screen}`],
    ["shared-ad", async (p) => { await p.evaluate(() => window.onSharedText('למכירה טויוטה קורולה 2021, 66,000 ק"מ, 89,000 ₪. טלפון 050-0000000. מספר רכב 12-345-67')); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "1234567" || `an ad shared into the app should check its plate 12-345-67 (not the phone, the price or the mileage), got ${m.screen} ${m.carPlate}`],
    ["shared-none", (p) => p.evaluate(() => window.onSharedText("נתראה מחר בשמונה")), (m) => m.screen === "home" && !m.carOn || `a shared text without a plate should lead home with a note, got ${m.screen}`],
    ["voice", async (p) => { await p.evaluate(() => window.onVoiceResult("ארבע ארבע ארבע ארבע ארבע ארבע ארבע")); await settle(p); }, (m) => m.screen === "car" && m.carPlate === "4444444" || `the voice search heard 4444444 and should check it, got ${m.screen} ${m.carPlate}`],
    ["update", (p) => p.evaluate(() => { try { localStorage.removeItem("updAsked"); } catch {} window.onUpdateState("available"); }), (m) => /גרסה חדשה/.test(m.snack) || `an available update should be offered on the snack bar, got "${m.snack}"`],
    ["home", nav("search"), (m) => m.screen === "home" && m.home || `home: ${m.screen}`],
  ] },
  // app: the phone's alerts in each of the phone's own states (MainActivity.alertsState): off, one press asks; blocked, the press opens the phone's
  // settings, the only place left (it did nothing until 24.12.2026); on, no row and no question. And the file's question promises only a reminder whose
  // day has not passed: a month and a week before, a week before, or the date alone. alerts-check.cjs walks the same on an emulator
  { name: "alerts-ask", app: true, once: true, steps: [
    ["off", async (p, c) => { await p.evaluate(() => { window.__al = "off"; window.AndroidApp.alertsState = () => window.__al; }); await nav("alerts")(p); await p.evaluate(() => { window.__calls = []; }); await tap("#out [data-alerts]")(p); await p.waitForTimeout(450); },
      async (m, c) => { const [calls, t] = [await c.page.evaluate(() => window.__calls.join()), await outText(c.page)]; return /setAlerts/.test(calls) && !/alertSettings/.test(calls) && /ההתראות בטלפון כבויות/.test(t) && /להפעלה/.test(t) || `alerts that are off: a press should ask the phone (called ${calls || "nothing"}; the screen says "${t.slice(0, 120)}")`; }],
    ["refused", async (p) => { await p.evaluate(() => { window.__al = "blocked"; window.onAlertsPermission(false); }); await p.waitForTimeout(150); await p.evaluate(() => { window.__calls = []; }); await tap("#out [data-alerts]")(p); await p.waitForTimeout(450); },
      async (m, c) => { const [calls, t, says] = [await c.page.evaluate(() => window.__calls.join()), await outText(c.page), await told(c.page)]; return /alertSettings/.test(calls) && !/setAlerts/.test(calls) && /הטלפון חוסם התראות מלוחית/.test(t) && /להגדרות/.test(t) && /ההתראות נשארו כבויות\.?$/.test(says) || `alerts the phone blocks: a press should open the phone's settings (called ${calls || "nothing"}; the screen says "${t.slice(0, 120)}", the line "${says}")`; }],
    ["on", async (p) => { await p.evaluate(() => { window.__al = "on"; window.__toasts = []; window.onAlertsPermission(true); }); await p.waitForTimeout(150); },
      async (m, c) => { const [n, says] = [await c.page.evaluate(() => document.querySelectorAll("#out [data-alerts], #out .anote").length), await told(c.page)]; return !n && /ההתראות פועלות/.test(says) || `alerts that are on: the row should go (${n} left) and the page say so ("${says}")`; }],
    ["file-ask", async (p, c) => { await p.evaluate(() => { window.__al = "off"; }); await check()(p, c); },
      async (m, c) => { const says = await c.page.evaluate(() => [40, 20, 5].map((n) => { const d = new Date(); d.setDate(d.getDate() + n); const D = { ...current, v: { ...current.v, tokef_dt: d.toISOString().slice(0, 10) } }, e = document.createElement("div"); e.innerHTML = alertAsk(D); return (e.querySelector("b") || { textContent: "nothing" }).textContent.replace(/\d[\d./]*(?<=\d)/g, "D"); }).join("|"));
        const want = "הטסט ב-D. נזכיר חודש לפני, ושוב שבוע לפני.|הטסט ב-D, בעוד D יום. נזכיר שבוע לפני.|הטסט ב-D, בעוד D ימים. נזכיר גם בשנה הבאה, חודש לפני."; return says === want || `the file's question 40, 20 and 5 days before the test should be "${want}", it is "${says}"`; }],
  ] },
  // app: the keyboard (the app resizes the page above it, as adjustResize does): the plate field and its button stay in view, the
  // bottom bar steps aside, and the car is checked from the keyboard's own key. app-real.cjs opens the phone's real keyboard
  { name: "keyboard", app: true, once: true, steps: [
    ["open", async (p, c) => { await p.click("#plate"); await p.setViewportSize({ width: c.dev.w, height: c.dev.h - Math.round(c.dev.h * 0.42) }); await p.evaluate(() => { const a = document.activeElement; if (a && a.scrollIntoViewIfNeeded) a.scrollIntoViewIfNeeded(false); }); }, (m, c) => kbView(c)],
    ["type", async (p, c) => { await p.fill("#plate", c.plate); }, (m, c) => kbView(c)],
    // Back closes only the keyboard and the field keeps its focus: the bottom bar comes back with the full screen, and steps aside again
    // when the field is tapped and the keyboard opens once more
    ["kb-back", async (p, c) => { await p.setViewportSize({ width: c.dev.w, height: c.dev.h }); await p.waitForTimeout(150); }, (m) => !!m.nav && m.focus === "plate" || `after Back closed the keyboard (the field still focused: ${m.focus}) the bottom bar should be back, ${m.nav ? "it is" : "it is not"}`],
    ["kb-again", async (p, c) => { await p.click("#plate"); await p.setViewportSize({ width: c.dev.w, height: c.dev.h - Math.round(c.dev.h * 0.42) }); await p.waitForTimeout(150); }, (m, c) => kbView(c)],
    ["check", async (p, c) => { await p.press("#plate", "Enter"); await p.setViewportSize({ width: c.dev.w, height: c.dev.h }); await p.evaluate(() => document.activeElement && document.activeElement.blur()); await settle(p); }, isCar()],
    ["bar-back", null, (m) => !!m.nav || "the bottom bar did not come back after the keyboard closed"],
  ] },
  // a number pasted into the plate field: with an invisible mark before it, or inside a whole message, the number itself goes in (the field used to cut a
  // pasted text after ten characters, and what was left was another car's number: audit 24.12.2026); a text without one leaves the field alone and says so;
  // a browser that does not let the page read what was copied (the ones inside Facebook and Instagram on Android) is not told that nothing was copied
  { name: "paste", once: true, steps: [
    ["mark", paste("#plate", "\u200e 111-22-233"), (m) => m.plateVal === "111-22-233" || `a number pasted with a mark before it should go in whole, the field has "${m.plateVal}"`],
    ["message", paste("#plate", 'למכירה קורולה 2021, 66,000 ק"מ, 89,000 ₪, טל 050-0000000, מספר 76-543-21, טסט עד 12.03.2027'), (m) => m.plateVal === "76-543-21" || `the plate inside a pasted message should go in, the field has "${m.plateVal}"`],
    ["part", async (p) => { await p.fill("#plate", ""); await paste("#plate", "543")(p); }, async (m, c) => await c.page.evaluate(() => window.__pastedAsIs) === "543" || "a few pasted digits should go in as they are"],
    ["none", paste("#plate", "נתראה מחר ב-12.03"), async (m, c) => m.plateVal === "" && /לא מצאנו/.test(await lineSays(c.page)) || `a pasted text without a plate should leave the field empty and say so, the field has "${m.plateVal}", the line "${await lineSays(c.page)}"`],
    ["typed-whole", async (p) => { await p.locator("#plate").focus(); await p.keyboard.insertText("רכב 765-43-21"); }, (m) => m.plateVal === "רכב 765-43-21" || `the field cuts a text that came through the keyboard: "${m.plateVal}"`],
    ["refused", async (p, c) => { await p.fill("#plate", ""); await p.evaluate(() => { if (window.AndroidApp) window.AndroidApp.readClipboard = () => { throw new Error("no"); }; else Object.defineProperty(navigator, "clipboard", { configurable: true, value: { readText: async () => { throw new DOMException("Read permission denied.", "NotAllowedError"); } } }); }); await p.waitForTimeout(600); await p.click("#pastePlate"); }, async (m, c) => /לא נותן לקרוא/.test(await lineSays(c.page)) && m.focus === "plate" || `when the browser refuses to read what was copied the page should say how to paste, it says "${await lineSays(c.page)}" (focus ${m.focus})`],
    ["check", async (p) => { await p.fill("#plate", "רכב 44-444-44 של העבודה"); await p.press("#plate", "Enter"); await settle(p); }, isCar("4444444")],
  ] },
  // a report opened from a post, in the browser inside Facebook: "copy the link" says what to do with it, and the words stay long enough to be read
  { name: "in-app", web: true, once: true, when: (c) => c.dev.id === "android-360", agent: "Mozilla/5.0 (Linux; Android 14; SM-A546B Build/UP1A.231005.007; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/129.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/487.0.0.0.0;]", steps: [
    ["report", async (p) => { await p.goto(new URL("/?plate=4444444&s=wa", p.url()).href); await settle(p); }, isCar("4444444")],
    ["copy", async (p) => { await p.evaluate(() => { window.__toasts = []; }); await tap("[data-act=copylink]")(p); await p.waitForTimeout(3000); }, async (m, c) => { const all = await told(c.page), now = await c.page.evaluate(() => document.getElementById("toast").textContent); return all === now && /^הקישור הועתק\. הדביקו אותו בדפדפן רגיל/.test(now) || `"copy the link" should say where to paste it, for longer than 3 s: it said "${all}", and now "${now}"`; }],
    // there is no calendar in that browser: Google's sales page opened, and the row then said "opened in the calendar"
    ["calendar", async (p) => { await p.evaluate((l) => { localStorage.setItem("savedVehicles", l); window.__toasts = []; }, JSON.stringify([{ ...S1, plate: "4444444", title: "מרצדס בנץ GLE", tokef: day(200), checked: Date.now(), pend: [] }])); await p.goto(new URL("/#alerts", p.url()).href); await p.reload(); await p.waitForSelector("#alertsHead", { timeout: 8000 }); await tap("#out [data-calsaved]")(p); await p.waitForTimeout(900); },
      async (m, c) => { const says = await told(c.page), row = await outText(c.page); return m.screen === "alerts" && /הקישור לרכב הועתק/.test(says) && !/נפתחה? ביומן/.test(row) || `the calendar button inside another app's browser should copy the car's link and not say that a calendar opened: ${m.url} says "${says}", the row "${row.slice(0, 120)}"`; }],
  ] },
  // the website on an iPad on its side: the bar is at the top and holds a plate field on a car; typing in it keeps the bar (and the field)
  // on screen, a touch screen or not
  { name: "bar-field", web: true, once: true, devOnly: true, steps: [
    ["check", check(), isCar()],
    ["bar-field", async (p) => { await p.click("#bnPlate"); await p.waitForTimeout(150); }, (m) => !!m.nav && m.focus === "bnPlate" || `typing in the top bar's plate field hides the bar with the field in it (bar ${m.nav ? "shown" : "hidden"}, focus ${m.focus})`],
    ["bar-check", async (p) => { await p.fill("#bnPlate", "4444444"); await p.press("#bnPlate", "Enter"); await settle(p); }, isCar("4444444")],
  ] },
];
// the keyboard is open: the field has the focus and is in view with its button, and the bottom bar is out of the way
const kbView = async (c) => {
  const k = await c.page.evaluate(() => { const r = (id) => { const e = document.getElementById(id); if (!e) return null; const b = e.getBoundingClientRect(); return [Math.round(b.top), Math.round(b.bottom)]; }; const n = document.getElementById("bnav"), on = n && getComputedStyle(n).display !== "none"; return { h: innerHeight, plate: r("plate"), go: r("go"), nav: on ? Math.round(n.getBoundingClientRect().top) : null, focus: document.activeElement && document.activeElement.id }; });
  if (k.focus !== "plate") return `the plate field lost the focus when the keyboard opened (focus ${k.focus})`;
  if (!k.plate || k.plate[0] < 0 || k.plate[1] > k.h) return `the plate field is not in view above the keyboard (field ${k.plate}, visible height ${k.h})`;
  if (!k.go || k.go[0] < 0 || k.go[1] > k.h) return `the check button is not in view above the keyboard (button ${k.go}, visible height ${k.h})`;
  if (k.nav !== null) return k.nav < k.go[1] ? `the bottom bar rides up over the plate field with the keyboard open (bar top ${k.nav}, button bottom ${k.go[1]})` : `the bottom bar rides on top of the keyboard instead of stepping aside while typing (bar top ${k.nav}, visible height ${k.h})`;
  return true;
};


// ---- the sweep: every control of a screen pressed one at a time, each in a fresh copy of the screen when the one before changed it.
// Something must happen: another screen, a sheet or menu, a toast, a section opening, the page changing, focus moving to something
// else, a stored setting, a share / copy / new window / call to the app, a question (confirm) or a download. A press that changes
// nothing is a dead control (warning); a page error is blocking; the layout is measured after every press and what the press itself
// broke is reported like a journey step. Links are not pressed: a link inside the site must lead to a file the site has.
const tabTo = (t) => async (p) => { const b = p.locator(`.tabs [data-tab=${t}]`); if (await b.count()) await b.click(); };
// every folded card and <details> of the screen opened, so the controls inside them are pressed too (the plain "car" keeps the screen as it opens)
const unfold = async (p) => { await p.evaluate(() => { for (const h of document.querySelectorAll("#out .head[data-fold][aria-expanded=false]")) h.click(); for (const d of document.querySelectorAll("#out details:not([open])")) d.open = true; }); await p.waitForTimeout(200); };
const SWEEP = [
  { name: "home", steps: [unfold] },
  { name: "car", steps: [check()] },
  ...["overview", "recalls", "buy", "file", "specs"].map((t) => ({ name: `car-${t}-open`, steps: [check(), tabTo(t), unfold] })),
  { name: "car-menu", steps: [check(), tap("#chead [data-act=cmenu]")] },
  { name: "cars", steps: [nav("cars"), unfold] },
  { name: "alerts", steps: [nav("alerts"), unfold] },
  { name: "settings", steps: [tap("#openSettings, #bnSet")] },
  // the frame: the plate field and its buttons (an empty field, paste, camera, voice), the bars and the footer
  { name: "frame", steps: [], roots: ".band, #savedBar, #bnav, body > footer" },
  { name: "frame-car", steps: [check()], roots: ".band, #bnav, body > footer" },
];
const SWEEP_RUNS = QUICK ? [["app-360", "one"], ["web-1280", "one"]]
  : [["app-360", "one"], ["app-360", "owner"], ["app-360", "empty"], ["web-390", "many"], ["web-1280", "one"], ["web-1280", "many"], ["web-1280", "owner"]];
// the controls of the screen, in the open sheet or menu when there is one; two of each kind (one car row of a list stands for all)
const controls = (page, sel) => page.evaluate((sel) => {
  const vis = (e) => { const b = e.getBoundingClientRect(), cs = getComputedStyle(e); return b.width > 0 && b.height > 0 && cs.visibility !== "hidden" && cs.display !== "none" && cs.opacity !== "0" && !e.closest("[hidden]") && !e.closest("details:not([open]) > :not(summary)"); };
  const pathOf = (e) => { const parts = []; for (let n = e; n && n !== document.body; n = n.parentElement) { if (n.id) { parts.unshift("#" + CSS.escape(n.id)); break; } const i = [...n.parentElement.children].filter((x) => x.tagName === n.tagName).indexOf(n) + 1; parts.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${i})`); } return parts.join(" > "); };
  const label = (e) => (e.getAttribute("aria-label") || e.textContent || e.className || e.tagName).replace(/\s+/g, " ").trim().slice(0, 40);
  const pop = [...document.querySelectorAll(".sheet:not([hidden]), .doc-view, #roadSheet, .ch-menu")].filter(vis).pop();
  const roots = sel ? [...document.querySelectorAll(sel)] : pop ? [pop] : [document.getElementById("chead"), document.getElementById("out")].filter(Boolean);
  const kinds = {}, list = [], seen = new Set();
  for (const r of roots) for (const e of r.querySelectorAll("button, a[href], [role=tab], [role=button], summary, label:has(input[type=checkbox]), [data-act], [data-url], [data-open]")) {
    if (seen.has(e)) continue; seen.add(e);
    if (!vis(e) || e.disabled || e.getAttribute("aria-disabled") === "true" || e.getAttribute("aria-selected") === "true" || e.getAttribute("aria-current") || (e.getAttribute("aria-pressed") === "true" && e.closest(".seg, .pills, .yrs, .fchips, [role=radiogroup]")) || e.closest(".sr-only")) continue;
    const kind = e.tagName + "." + [...e.classList].sort().join(".") + "[" + Object.keys(e.dataset).sort().join(",") + "]" + (e.dataset.act || e.dataset.tab || "");
    if ((kinds[kind] = (kinds[kind] || 0) + 1) > 2) continue;
    const href = e.tagName === "A" ? e.getAttribute("href") : null;
    list.push({ path: pathOf(e), label: label(e), href: href && !href.startsWith("#") ? href : null });
  }
  return list;
}, sel || null);
// what a press can change, in a few numbers
const signature = (page) => page.evaluate(() => {
  const h = (t) => { let x = 0; for (let i = 0; i < t.length; i++) x = (x * 31 + t.charCodeAt(i)) | 0; return x; };
  const vis = (e) => e && e.getClientRects().length > 0 && getComputedStyle(e).visibility !== "hidden";
  const pathOf = (e) => { const parts = []; for (let n = e; n && n !== document.body; n = n.parentElement) { if (n.id) { parts.unshift("#" + CSS.escape(n.id)); break; } const i = [...n.parentElement.children].filter((x) => x.tagName === n.tagName).indexOf(n) + 1; parts.unshift(`${n.tagName.toLowerCase()}:nth-of-type(${i})`); } return parts.join(" > "); };
  let ls = ""; try { ls = JSON.stringify(Object.entries(localStorage).sort()); } catch {}
  const a = document.activeElement;
  return {
    screen: document.body.dataset.screen, url: location.href, pop: [...document.querySelectorAll(".sheet:not([hidden]), .doc-view, #roadSheet, .ch-menu, [role=dialog]:not([hidden])")].filter(vis).map((e) => e.id || e.className).join(","),
    page: h(((document.getElementById("out") || {}).innerHTML || "") + ((document.getElementById("chead") || {}).innerHTML || "")),
    open: document.querySelectorAll("details[open], [aria-expanded=true], [aria-pressed=true], [aria-checked=true], input:checked").length,
    toast: [...document.querySelectorAll(".toast, #snack")].filter(vis).map((e) => e.textContent).join("|"), fx: window.__fx || 0, ls: h(ls),
    said: h([...document.querySelectorAll("[role=status], [role=alert], [aria-live]")].map((e) => e.textContent).join("|")),   // a line like "אין מה להדביק" under the field
    y: Math.round(scrollY), theme: document.documentElement.className + "/" + (document.documentElement.dataset.theme || ""), focus: a && a !== document.body ? pathOf(a) : "",
  };
});

// Safari's engine reports a load it could not finish (the network switched off, a check left half way) as a page error whose text ends
// "due to access control checks": that is the network, not the page's code, and each journey's own rules judge what the person then
// sees. The engine of iOS 15.4 says the address alone ("/luchit.app/fuel.json."). An exception the page throws still blocks
const pageErr = (run, at) => (e) => {
  if (ENGINE === "webkit" && (/due to access control checks\.?$/.test(e.message) || /^\/[\w.-]+\.\w+\/\S+$/.test(e.message))) { tally.cut++; return; }
  add("block", "error", run, at(), "page error: " + e.message.slice(0, 160));
};
// a browser context for one run: the network mocked (the registry answers from RECS), the data state in localStorage, the app's bridge
// in the app; window.__fx counts what a press can do outside the page (a share, a copy, a new window, a call to the app)
async function openCtx(browser, dev, theme, stateName, J) {
  const app = dev.ua === "app";
  // in Safari's engine a page the service worker controls sends its requests past Playwright's routes, so from the worker's first
  // claim the registry mock was gone and every lookup went to the real network (26.10, 3,135 findings): there the worker is left out
  const opts = { viewport: { width: dev.w, height: dev.h }, deviceScaleFactor: 1, isMobile: dev.mobile ?? dev.w < 900, hasTouch: dev.touch ?? dev.w < 900, colorScheme: theme, locale: "he-IL", userAgent: (J && J.agent) || UA[dev.ua], ...(ENGINE === "webkit" ? { serviceWorkers: "block" } : {}) };
  let ctx;
  if (ENGINE === "webkit") {   // a profile on disk, as Safari has (see the top of this file), removed when the run closes it
    const dir = fs.mkdtempSync(path.join(require("node:os").tmpdir(), "uf-webkit-"));
    ctx = await require("playwright").webkit.launchPersistentContext(dir, opts);
    const close = ctx.close.bind(ctx); ctx.close = async () => { await close(); fs.rmSync(dir, { recursive: true, force: true }); };
  } else ctx = await browser.newContext(opts);
  await ctx.route(/^https?:\/\/(?!127\.0\.0\.1|localhost)/, (r) => r.abort());
  // a journey's remote switches (flags branch, flags.json); without J.flags the file is unreachable and every switch is off, as on a failed fetch
  if (J && J.flags) await ctx.route(/raw\.githubusercontent\.com\/ddsabag\/vehicle-app\/flags\/flags\.json/, (r) => r.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(J.flags) }));
  // a mocked answer would still arrive with the context offline, so the mock stops answering too; hold: a slow line, each answer waits that long; gov: the error journeys' answers, for a part of a journey
  const net = { offline: false, hold: 0, gov: "" }, answer = (r) => govRoute(r, net.gov || J && J.gov);
  await ctx.route(/data\.gov\.il/, (r) => (net.offline ? r.abort("internetdisconnected") : net.hold ? new Promise((ok) => setTimeout(ok, net.hold)).then(() => answer(r)).catch(() => {}) : answer(r)));
  // an old browser tool (see --engine webkit above) does not know the serviceWorkers option, so there the page's own call registers nothing
  if (ENGINE === "webkit") await ctx.addInitScript(() => { try { navigator.serviceWorker.register = () => new Promise(() => {}); } catch {} });
  await ctx.addInitScript(({ ls, app, bridge, quiet }) => {
    // the data state is laid down on the context's first page only (a cookie marks it), so a reload keeps what a journey stored; null takes a key out
    try { if (!/(?:^|; )uf_seeded=1/.test(document.cookie)) { localStorage.setItem("analyticsOff", "1"); for (const [k, v] of Object.entries(ls)) v === null ? localStorage.removeItem(k) : localStorage.setItem(k, v); document.cookie = "uf_seeded=1; path=/"; } } catch {}
    // every toast the page shows, for told(): the page clears each one after 2.2 s
    window.__toasts = [];
    document.addEventListener("DOMContentLoaded", () => { const t = document.getElementById("toast"); if (t) new MutationObserver(() => { const s = t.textContent.trim(); if (s && window.__toasts[window.__toasts.length - 1] !== s) window.__toasts.push(s); }).observe(t, { childList: true, characterData: true, subtree: true }); });
    window.__pops = 0; addEventListener("popstate", () => { window.__pops++; });
    window.__fx = 0; const fx = () => { window.__fx++; };
    window.__calls = [];
    if (app) window.AndroidApp = Object.fromEntries(bridge.map((n) => [n, (...a) => { window.__calls.push(n); if (!quiet.includes(n)) fx(); return n === "alertsState" ? "on" : n === "readClipboard" ? "" : n === "systemDark" ? matchMedia("(prefers-color-scheme: dark)").matches : undefined; }]));
    try { window.open = () => { fx(); return null; }; window.print = fx; } catch {}
    try { if (navigator.clipboard) navigator.clipboard.writeText = async () => { fx(); }; } catch {}
    try { if (navigator.share) { navigator.share = async () => { fx(); }; } } catch {}
    window.__cls = { v: 0, src: [] };
    try { new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) { window.__cls.v += e.value; window.__cls.src.push((e.sources || []).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).join("|").slice(0, 80)); } }).observe({ type: "layout-shift", buffered: true }); } catch {}
  }, { ls: { theme, homeSheet: "1", ...STATES[stateName], ...((J && J.ls) || {}) }, app, bridge: BRIDGE, quiet: QUIET_BRIDGE });
  return { ctx, net, app };
}
// why a step could not act: what lay over the control (Playwright names it), an open sheet or menu, the bottom bar stepped aside for the keyboard
const underOf = (msg) => { const l = (String(msg).match(/<[^\n]*?> intercepts pointer events/) || [])[0]; if (!l) return ""; const t = (l.match(/^<([a-z0-9-]+)/i) || [])[1] || "", id = (l.match(/\sid="([^"]+)"/) || [])[1], cl = (l.match(/\sclass="([^"]+)"/) || [])[1]; return t + (id ? "#" + id : cl ? "." + cl.split(" ")[0] : ""); };
// Playwright's own last word on the control, from its call log: never on screen, not visible, not stable, outside the viewport
const lastWord = (msg) => {
  const lines = String(msg).replace(/\x1b\[[0-9;]*m/g, "").split("\n").map((s) => s.trim().replace(/^-\s*/, "").replace(/^\d+ × /, ""));
  if (!lines.some((s) => s.startsWith("locator resolved to")) && lines.some((s) => s.startsWith("waiting for locator"))) return "no such control on the screen";
  return [...lines].reverse().find((s) => /^element is /.test(s)) || "";
};
const whyNot = async (page, e) => {
  const under = underOf(e.message), said = !under && lastWord(e.message), s = await page.evaluate(() => ({ open: [...document.querySelectorAll(".sheet:not([hidden]), .doc-view, .ch-menu")].filter((x) => x.getClientRects().length).map((x) => x.id ? "#" + x.id : "." + x.className.split(" ")[0]), kb: document.body.classList.contains("kb") })).catch(() => ({ open: [], kb: false }));
  return [under && `under ${under}`, said, s.open.length && `open: ${s.open.join(", ")}`, s.kb && "the bottom bar stepped aside for the keyboard"].filter(Boolean).join("; ");
};

async function runJourney(browser, dev, theme, stateName, J) {
  const run = `${J.name}/${stateName}/${dev.id}/${theme}`;
  const { ctx, net, app } = await openCtx(browser, dev, theme, stateName, J);
  const page = await ctx.newPage();
  let step = "load";
  page.on("pageerror", pageErr(run, () => step));
  // the page's console errors, told with a step that failed (a load the test network refused is not one)
  const said = []; page.on("console", (msg) => { if (msg.type() === "error" && !/Failed to load resource/.test(msg.text())) said.push(msg.text().replace(/\s+/g, " ").slice(0, 120)); });
  await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForSelector("#homeMark", { state: "attached", timeout: 15000 }).catch(() => add("block", "logic", run, step, "home did not render"));
  await page.addStyleTag({ content: "*{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}" });
  const c = { dev, theme, state: stateName, app, ctx, net, page, plate: stateName === "many" ? "4444444" : "1234567" };
  const seen = [];   // per step: {step, screen, nav, col, vw}
  let prev = null;
  for (const [name, act, expect] of J.steps) {
    step = name;
    await page.evaluate(() => { window.__cls.v = 0; window.__cls.src = []; window.__toasts = []; });
    const said0 = said.length, also = () => (said.length > said0 ? ` (console: ${said.slice(said0, said0 + 2).join(" · ")})` : "");
    if (act) { try { await act(page, c); } catch (e) { const why = await whyNot(page, e); add("block", "logic", run, step, "could not act: " + e.message.split("\n")[0].slice(0, 120) + (why ? ` [${why}]` : "") + also()); } }
    // layout shift is counted from two frames after the step's own redraw: a new screen in place of the old one is not a shift, what moves after it is
    await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => { window.__cls.v = 0; window.__cls.src = []; ok(); })))).catch(() => {});
    await page.waitForTimeout(450);
    let m; try { m = await measure(page); } catch (e) { add("block", "error", run, step, "measure failed: " + e.message.slice(0, 100)); continue; }
    let ok = expect ? await expect(m, c) : true;
    if (ok && ok.warn) { add("warn", "logic", run, step, ok.warn); ok = true; }
    if (ok !== true) add("block", "logic", run, step, ok + also());
    if (m.cls > 0.1) add("warn", "cls", run, step, `layout shift ${m.cls.toFixed(2)} on ${m.screen}: ${(await page.evaluate(() => window.__cls.src.slice(0, 4).join(" ; ")))}`);
    judgeStep(run, step, m, { app });
    if (ok === true && act === back && prev && ["screen", "sheet", "url", "carPlate", "msg", "tab"].every((k) => prev[k] === m[k]) && !(m.screen === "home" && m.home)) add("block", "logic", run, step, `Back did nothing on ${m.screen} (a dead press)`);
    prev = m;
    seen.push({ step: name, screen: m.screen, sheet: m.sheet, nav: m.nav, col: m.col, title: m.title, y: m.y, vw: m.vw });
    if (SHOTS) await page.screenshot({ path: path.join(OUT, "shots", `${run.replace(/\//g, "__")}__${name}.png`) }).catch(() => {});
  }
  { const bill = app ? (await page.evaluate(() => window.__calls || []).catch(() => [])).filter((n) => BILLING_BRIDGE.test(n)) : [];
    if (bill.length) add("block", "logic", run, step, `the page called the billing bridge (${[...new Set(bill)].join(", ")}) while the consumer plans are retired`); }
  judgeRun(run, seen, dev.w);
  await ctx.close();
}

// The page's own script did not run: a browser too old to read it, or a file that never arrived. The visitor is told so in the page's own look, with a button and
// the common questions, and the counter hears of it. From 11.10 to 24.12.2026 an iPhone on iOS 15 got an empty frame here, and nobody knew
const DEAD_ON = ["app-360", "web-390", "web-1280"];
async function runDead(browser, dev) {
  const run = `not-up/empty/${dev.id}/light`, step = "load", { ctx, app } = await openCtx(browser, dev, "light", "empty", { ls: { analyticsOff: null } });
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8"), big = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].sort((a, b) => b[1].length - a[1].length)[0][1];
  await ctx.route(/^http:\/\/127\.0\.0\.1:\d+\/$/, (r) => r.fulfill({ status: 200, contentType: MIME[".html"], body: html.replace(big, () => "var broken = /(?<x/;") }));
  await ctx.addInitScript(() => Object.defineProperty(Object.getPrototypeOf(navigator), "webdriver", { configurable: true, get: () => false }));   // the counter leaves a driven browser out
  const page = await ctx.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
  if (!(await page.waitForSelector("#notUp", { timeout: 9000 }).catch(() => null))) add("block", "logic", run, step, "the page's script did not run, and the page says nothing about it");
  else {
    const s = await page.evaluate(() => ({ words: document.getElementById("notUp").innerText, btn: [...document.querySelectorAll("#out .link-btn")].some((b) => b.getClientRects().length), faq: !!document.querySelector("#faqSrc:not([hidden])"), over: document.documentElement.scrollWidth - innerWidth, dead: (window.__calls || []).includes("logError"),
      box: document.getElementById("notUp").getBoundingClientRect().bottom < innerHeight - 60, still: ["first", "firstRail"].filter((x) => { const e = document.getElementById(x); return e && [...e.querySelectorAll("*")].some((c) => c.getClientRects().length); }) }));   // 60: the bar at the bottom of the phone. still: the drawn first screen, whose box and rows answer no press here
    if (!s.btn || !s.faq || !s.box || s.still.length || (app && !s.dead) || !(app ? /Android System WebView/ : /luchit\.app/).test(s.words)) add("block", "logic", run, step, `the note of a page that did not load is not whole: ${JSON.stringify(s)}`);
    if (s.over > 0) add("block", "overflow", run, step, `the note of a page that did not load makes it scroll sideways by ${s.over}px`);
  }
  await ctx.close();
}

// «בדיקה» pressed before the page's own script came (a slow line). The press waits for the script, and the number never goes into an address: our server would see it,
// and the privacy page says that it does not. Until 25.12.2026 the browser sent the form by itself: /?plate=… and the whole page again
const EARLY_ON = ["app-360", "web-390"];
async function runEarly(browser, dev) {
  const run = `early-press/empty/${dev.id}/light`, step = "check", { ctx } = await openCtx(browser, dev, "light", "empty", {}), P = "4444444", base = `http://127.0.0.1:${server.address().port}`, asked = []; let pages = 0;
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8"), big = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].sort((a, b) => b[1].length - a[1].length)[0];
  let come; const held = new Promise((ok) => { come = ok; });
  ctx.on("request", (r) => { if (!r.url().startsWith(base)) return; asked.push(r.url().slice(base.length)); try { if (r.isNavigationRequest()) pages++; } catch {} });   // the service worker asks for the page too, and that is no loading
  await ctx.route((u) => u.origin === base && u.pathname === "/", (r) => r.fulfill({ status: 200, contentType: MIME[".html"], body: html.replace(big[0], () => '<script src="/late.js" defer></script>') }));
  await ctx.route((u) => u.origin === base && u.pathname === "/late.js", async (r) => { await held; await r.fulfill({ status: 200, contentType: MIME[".js"], body: big[1] }).catch(() => {}); });
  const page = await ctx.newPage(); await page.goto(base + "/", { waitUntil: "commit" });
  await page.waitForSelector("#go"); await page.fill("#plate", P); await page.click("#go", { noWaitAfter: true }); await page.waitForTimeout(500);
  const before = await page.evaluate(() => ({ up: !!window.appUp, msg: (document.getElementById("inMsg") || {}).textContent || "" })).catch(() => ({ up: false, msg: "" }));
  come();
  const car = await page.waitForFunction((n) => document.body.dataset.screen === "car" && String((current || {}).plate) === n, P, { timeout: 15000 }).then(() => true, () => false), at = await page.evaluate(() => location.pathname + location.search);
  const leak = asked.filter((u) => u.includes(P));
  if (before.up) add("block", "logic", run, step, "the page's script was not held back, so the test shows nothing");
  if (!before.msg) add("block", "logic", run, step, "a press before the page's script came gets no word on the screen");
  if (!car) add("block", "logic", run, step, "a press before the page's script came was lost: the car never opened");
  if (leak.length || at !== "/") add("block", "logic", run, step, `a press before the page's script came put the number into an address (${leak[0] || at}), which passes our server`);
  if (pages > 1) add("block", "logic", run, step, `a press before the page's script came loaded the whole page ${pages} times`);
  await ctx.close();
}

// «צילום לוחית» (the app). A number that was read wrong is another person's car, so only a number that was read surely, or twice, opens a report; any other waits in the
// field for a look. Until 25.12.2026 whatever was read opened at once: 66 of 996 drawn photos opened another car, and a plate in the dark was not found at all. The
// pictures are drawn here and the reader of the letters is a stand-in: the real one comes from the network, which a journey does not have
const PHOTO_ON = ["app-360"];
async function runPhoto(browser, dev) {
  const run = `photo/empty/${dev.id}/light`, { ctx } = await openCtx(browser, dev, "light", "empty", {}), page = await ctx.newPage(); await page.goto(`http://127.0.0.1:${server.address().port}/`);
  await page.waitForFunction(() => window.appUp);
  await page.evaluate(() => {
    window.draw = (light, tilt) => { const c = document.createElement("canvas"), x = c.getContext("2d"), of = (r, g, b) => `rgb(${[r, g, b].map((v) => Math.round(v * light))})`; c.width = 1200; c.height = 900;
      x.fillStyle = of(120, 126, 134); x.fillRect(0, 0, 1200, 900); x.translate(600, 450); x.rotate(tilt * Math.PI / 180); x.fillStyle = of(20, 20, 20); x.fillRect(-268, -63, 536, 126); x.fillStyle = of(246, 197, 0); x.fillRect(-260, -55, 520, 110);
      x.fillStyle = of(15, 60, 160); x.fillRect(-260, -55, 42, 110); x.fillStyle = of(15, 15, 15); x.font = "bold 92px Arial, sans-serif"; x.textAlign = "center"; x.textBaseline = "middle"; x.fillText("44-444-44", 22, 6); return c; };
    // the marks in a cut: runs of columns that hold ink. A sliver of the strip or of the frame touches the edge, a digit does not
    window.marks = (c) => { const pad = 24, w = c.width - pad * 2, d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data, runs = []; let from = -1; for (let x = 0; x <= c.width; x++) { let k = 0; if (x < c.width) for (let y = 0; y < c.height; y++) if (!d[(y * c.width + x) * 4]) k++; if (k > 1 && from < 0) from = x; if (k <= 1 && from >= 0) { runs.push([from - pad, x - pad]); from = -1; } } const edge = runs.filter(([a, b]) => a < 3 || b > w - 3).length; return { cut: c.cut, digits: runs.length - edge, edge }; };
    scriptCache[LIBS.ocr] = Promise.resolve(); for (const u of [OCR_WORKER, OCR_CORE, OCR_CORE_SIMD]) sealedFiles[u] = Promise.resolve("blob:none");   // the reader is a stand-in, and so are the files it brings
    window.Tesseract = { createWorker: async () => ({ setParameters: async () => {}, terminate: async () => {}, recognize: async () => { await new Promise((ok) => setTimeout(ok, window.readMs || 0)); return { data: window.said.length > 1 ? window.said.shift() : window.said[0] }; } }) };
  });
  // the cut of a plate holds its seven digits and two dashes, and nothing of the blue strip or the frame
  for (const [step, light, tilt] of [["by day", 1, 0], ["in the shade", 0.55, 0], ["in the dark", 0.3, 0], ["tilted", 1, 5]]) {
    const got = await page.evaluate(async ([l, t]) => { const im = new Image(); im.src = draw(l, t).toDataURL(); await im.decode(); const { crops } = plateCanvases(im); return crops.length ? crops[0].map((f) => marks(f())) : []; }, [light, tilt]);
    // tilted: a sliver of the strip may stay at the side, and then the cut says so and its number waits for a look
    if (!got.length || got.some((g) => g.digits !== 9 || (tilt ? g.edge && !g.cut : g.edge || g.cut))) add("block", "logic", run, step, `the plate was not cut whole and alone from a photo ${step}: ${JSON.stringify(got)} (seven digits and two dashes in each)`);
  }
  // [what the reader says, one picture after another; the number that opens; the number that waits in the field]
  const A = "44-444-44", W = "44-424-44", CASES = [["read surely", [[A, 93]], "4444444", null], ["read twice", [[A, 60], [A, 55]], "4444444", null], ["two sizes disagree", [[A, 60], [W, 62], ["44-4", 50]], null, A],
    ["a digit too many", [["1 " + A, 95]], null, A], ["dashes out of place", [["444-44-44", 95]], null, A], ["nothing", [["", 0]], null, null]];
  for (const [step, said, opens, waits] of CASES) {
    const got = await page.evaluate(async (list) => { window.said = list.map(([text, confidence]) => ({ text, confidence })); $("#plate").value = ""; const blob = await new Promise((ok) => draw(1, 0).toBlob(ok)); let car = null; const was = run; run = (n) => { car = n; }; try { await plateFromPhoto(new File([blob], "p.png", { type: "image/png" })); } finally { run = was; } return { car, field: $("#plate").value, msg: $("#inMsg").textContent }; }, said);
    const f = got.field.replace(/\D/g, "");
    if (got.car !== opens) add("block", "logic", run, step, `a photo (${step}) opened ${got.car || "no car"}, and it should open ${opens || "none"}`);
    if (!opens && f !== (waits || "").replace(/\D/g, "")) add("block", "logic", run, step, `a photo (${step}) left "${got.field}" in the field, and it should leave "${waits || ""}"`);
    if (!opens && !got.msg) add("block", "logic", run, step, `a photo (${step}) opened nothing and says nothing`);
  }
  // what was typed, or opened, while the photo was read wins over it (26.12.2026)
  for (const step of ["typed meanwhile", "went to the saved cars"]) {
    const got = await page.evaluate(async (step) => { goHome(); window.said = [{ text: "44-444-44", confidence: 93 }]; window.readMs = 500; const blob = await new Promise((ok) => draw(1, 0).toBlob(ok)); let car = null; const was = run; run = (n) => { car = n; };
      try { const read = plateFromPhoto(new File([blob], "p.png", { type: "image/png" })); await new Promise((ok) => setTimeout(ok, 200)); if (step === "typed meanwhile") $("#plate").value = "55-5"; else renderCars(); await read; } finally { run = was; window.readMs = 0; } return { car, field: $("#plate").value, screen: document.body.dataset.screen, msg: $("#inMsg").textContent }; }, step);
    if (got.car || got.msg || got.field !== (step === "typed meanwhile" ? "55-5" : "") || got.screen !== (step === "typed meanwhile" ? "home" : "cars")) add("block", "logic", run, step, `a photo that was read after the person ${step} should change nothing: ${JSON.stringify(got)}`);
  }
  await ctx.close();
}

// what one measured step must hold, wherever it ran (o.app: the Android app, which has no website frame)
function judgeStep(run, step, m, o) {
  const app = o.app;
  // o.large: the phone's largest font sizes (app-real.cjs, 175% and up), where a label on two lines, a control on a row of its own and a
  // row of uneven heights are the layout making room for the text (WCAG 1.4.4), not faults; text cut off, overlaps and anything past
  // the screen edge still are
  const reflowOk = !!o.large;
  if (m.over > 0) add("block", "overflow", run, step, `page scrolls sideways by ${m.over}px on ${m.screen}`);
  if (m.outside.length) add("block", "outside", run, step, `past the screen edge on ${m.screen}: ${m.outside.join(" · ")}`);
  if (m.wraps.length && !reflowOk) add(o.wrapSev || "warn", "wrap", run, step, `label on two lines on ${m.screen}: ${m.wraps.join(" · ")}`);
  if (m.overlaps.length) add("warn", "overlap", run, step, `controls overlap on ${m.screen}: ${m.overlaps.join(" · ")}`);
  if (m.clipped.length) add("warn", "clip", run, step, `text cut off on ${m.screen}: ${m.clipped.join(" · ")}`);
  if (m.twice.length) add("warn", "twice", run, step, `the same car is offered twice on ${m.screen}: ${m.twice.length} plates`);
  if (m.orphans.length && !reflowOk) add("warn", "orphan", run, step, `a control dropped to a line of its own on ${m.screen}: ${m.orphans.join(" · ")}`);
  if (m.bleed.length) add("warn", "bleed", run, step, `wider than the content column on ${m.screen}: ${m.bleed.join(" · ")}`);
  if (m.ragged.length && !reflowOk) add("warn", "ragged", run, step, `one row, different heights on ${m.screen}: ${m.ragged.join(" · ")}`);
  if (m.covered) add("warn", "covered", run, step, `the bottom bar covers "${m.covered}" at the end of ${m.screen}`);
  if (!m.sheet && m.nav && ({ home: "search", cars: "cars", alerts: "alerts" })[m.screen] && m.navCur !== ({ home: "search", cars: "cars", alerts: "alerts" })[m.screen]) add("block", "logic", run, step, `the bar highlights "${m.navCur}" on the ${m.screen} screen`);
  // the website's frame (blocking): a footer under every screen; on a wide screen no button floats over the list (compare sits in the
  // title row) and share and save carry their words
  const vw = m.vw, innerH = m.vh;   // the viewport now, not the device's first one: "rotate" turns a 1024 tablet to 768 wide
  if (!app && !m.sheet && !m.loading && ["home", "car", "cars", "alerts", "sub"].includes(m.screen) && !m.footer) add("block", "frame", run, step, `the website's footer is missing on ${m.screen}`);
  if (!app && vw >= 1000 && m.screen === "cars" && m.fab) add("block", "frame", run, step, "a floating compare button over the list on a wide screen (it belongs in the title row)");
  // a phone's bottom bar is one row of three tabs: anything more (the wide bar's gear, its search) makes it grow over the page
  if (vw < 1000 && m.nav && m.nav.bar[1] > innerH / 2 && m.nav.bar[3] > (o.barMax || 80)) add("block", "frame", run, step, `the bottom bar grew to ${m.nav.bar[3]}px on ${m.screen} (one row of three tabs is about 66px)`);
  if (!app && vw >= 1000 && m.screen === "car" && m.carOn && !m.sheet && !m.chLabels) add("block", "frame", run, step, "the wide car header shows share and save as bare icons");
  const dim = (m.chInk || []).filter(([, r]) => r < 3);   // 3:1 is the floor for large bold words; the header's own colours give 6 and more
  if (m.screen === "car" && !m.sheet && dim.length) add("block", "frame", run, step, `the car header's ${dim.map(([a, r]) => `${a} button (${r}:1)`).join(" and ")} words can hardly be read against the button`);
}

// what a whole journey must hold: seen = one entry per step {step, screen, sheet, nav, col, title, y, vw}; w = the device's own width
function judgeRun(run, seen, w) {
  // the navigation bar is the frame of every screen: same place, same size, same items, whatever screen is drawn
  for (const vw of new Set(seen.map((s) => s.vw))) {
    const withNav = seen.filter((s) => s.nav && !s.sheet && s.vw === vw);
    if (withNav.length < 2) continue;
    const ref = withNav[0];
    for (const s of withNav.slice(1)) {
      const k = (n) => JSON.stringify([n.bar, n.inner, n.items]);
      if (k(s.nav) !== k(ref.nav)) {
        // each moved item with its place on both screens (name:x,y,w,h), so the finding says where the bar was and where it went
        const was = (x) => (ref.nav.items.find((r) => r.split(":")[0] === x.split(":")[0]) || "-:none").split(":").slice(1).join(":");
        const diff = s.nav.items.filter((x) => !ref.nav.items.includes(x)).map((x) => `${x.split(":")[0]} ${was(x)} → ${x.split(":").slice(1).join(":")}`)
          .concat(JSON.stringify(s.nav.bar) !== JSON.stringify(ref.nav.bar) ? [`bar ${ref.nav.bar} → ${s.nav.bar}`] : [], JSON.stringify(s.nav.inner) !== JSON.stringify(ref.nav.inner) ? [`frame ${ref.nav.inner} → ${s.nav.inner}`] : []);
        add("block", "nav-moved", run, s.step, `the navigation bar moved between ${ref.screen} (${ref.step}) and ${s.screen}: ${diff.slice(0, 3).join(" · ")}`);
      }
    }
  }
  // the screen titles of the tabs ("הרכבים שלי", "התראות"): same place and size on both, like the bar
  for (const vw of new Set(seen.map((s) => s.vw))) {
    const ts = seen.filter((s) => s.vw === vw && s.title && s.title.kind === "vhead" && !s.sheet && s.y < 3), ref = ts[0];   // a list come back to in its middle has its title above the screen
    for (const s of ts.slice(1)) if (s.screen !== ref.screen && (Math.abs(s.title.r[1] - ref.title.r[1]) > 2 || s.title.fs !== ref.title.fs || (w < 700 && Math.abs((s.title.r[0] + s.title.r[2]) - (ref.title.r[0] + ref.title.r[2])) > 2)))
      add("warn", "title-moved", run, s.step, `the screen title moves between ${ref.screen} and ${s.screen}: ${JSON.stringify(ref.title.r)} ${ref.title.fs} → ${JSON.stringify(s.title.r)} ${s.title.fs}`);
  }
  // the content column: 680px for one column and 1080px beside a list or a rail are the design, but every screen keeps one centre line
  const cols = {}; for (const s of seen) if (s.col && !s.sheet && s.vw === w) cols[s.screen] = cols[s.screen] || s.col;
  const ws = Object.entries(cols).map(([k, v]) => [k, v[0], v[2]]);
  if (w >= 768 && ws.length > 1 && Math.max(...ws.map((x) => x[1] + x[2] / 2)) - Math.min(...ws.map((x) => x[1] + x[2] / 2)) > 2) add("warn", "column", run, "-", `the content column is off the centre line on one screen: ${ws.map((x) => `${x[0]} x=${x[1]} w=${x[2]}`).join(" · ")}`);
}

const tally = { pressed: 0, links: 0, cut: 0 };   // for the closing line: how much the sweep pressed and checked, the loads Safari's engine saw cut
async function runSweep(browser, dev, stateName, S) {
  const run = `sweep:${S.name}/${stateName}/${dev.id}`;
  let ctx = null, page = null, step = "load", base = null, asked = 0, saved = 0, opened = 0;
  // a new context each time: what a press stored (a car saved, a file opened) must not change the next copy of the screen
  const fresh = async () => {
    if (ctx) await ctx.close().catch(() => {});
    const o = await openCtx(browser, dev, "light", stateName, S), { net, app } = o; ctx = o.ctx;
    page = await ctx.newPage();
    page.on("pageerror", pageErr(run, () => step));
    page.on("dialog", (d) => { asked++; d.dismiss().catch(() => {}); });
    page.on("download", () => { saved++; });
    page.on("popup", (p) => { opened++; p.close().catch(() => {}); });
    page.on("filechooser", () => { opened++; });   // "צילום לוחית", "הוספת מסמך": the phone's picker opens
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForSelector("#homeMark", { state: "attached", timeout: 15000 });
    await page.addStyleTag({ content: "*{animation:none!important;transition:none!important;scroll-behavior:auto!important;caret-color:transparent!important}" });
    const c = { dev, theme: "light", state: stateName, app, ctx, net, page, plate: stateName === "many" ? "4444444" : "1234567" };
    for (const act of S.steps) await act(page, c);
    await page.waitForTimeout(300);
    base = await measure(page);
  };
  try { await fresh(); } catch (e) { add("block", "logic", run, step, "could not reach the screen: " + e.message.split("\n")[0].slice(0, 120)); if (ctx) await ctx.close(); return; }
  const list = await controls(page, S.roots);
  if (process.env.UF_DEBUG) console.log(`  ${run}: ${list.length} controls`);
  let dirty = false, n = 0;
  for (const ctl of list) {
    step = `press "${ctl.label}"`;
    if (ctl.href) {
      if (!/^[a-z][a-z0-9+.-]*:/i.test(ctl.href) || ctl.href.startsWith(`http://127.0.0.1:${server.address().port}`)) {
        const u = new URL(ctl.href, `http://127.0.0.1:${server.address().port}/`), f = path.join(ROOT, decodeURIComponent(u.pathname));
        tally.links++;
        if (u.pathname !== "/" && !fs.existsSync(f) && !fs.existsSync(f + ".html") && !fs.existsSync(path.join(f, "index.html"))) add("warn", "link", run, step, `a link on ${S.name} to a page the site does not have: ${ctl.href}`);
      }
      continue;
    }
    if (dirty) { try { await fresh(); } catch { continue; } dirty = false; }
    const loc = page.locator(ctl.path).first();
    if (!(await loc.count()) || !(await loc.isVisible().catch(() => false))) { if (process.env.UF_DEBUG) console.log(`  ${run} ${step}: not found on a fresh copy`); continue; }
    await loc.scrollIntoViewIfNeeded({ timeout: 2000 }).catch(() => {});
    const b = await signature(page); asked = 0; saved = 0; opened = 0;
    try { await loc.click({ timeout: 2500 }); }
    catch (e) { const m = /<([a-z]+)[^>]*?(?:class="([^"]*)"|id="([^"]*)")?[^>]*> intercepts pointer events/.exec(e.message); add("warn", "covered", run, step, `"${ctl.label}" on ${S.name} could not be pressed: ${m ? `under ${m[1]}${m[3] ? "#" + m[3] : m[2] ? "." + m[2].split(" ")[0] : ""}` : e.message.split("\n")[0].slice(0, 80)}`); dirty = true; continue; }
    n++; tally.pressed++;
    if (process.env.UF_DEBUG) console.log(`  ${run} ${step}`);
    await page.waitForTimeout(400);
    let a; try { a = await signature(page); } catch { dirty = true; continue; }   // the press left the page
    const moved = Object.keys(b).filter((k) => k !== "focus" && b[k] !== a[k]);
    if (!moved.length && !(a.focus !== b.focus && a.focus !== ctl.path) && !asked && !saved && !opened) add("warn", "dead", run, step, `pressing "${ctl.label}" on ${S.name} changes nothing`);
    // what the press itself broke (problems that were not on the screen before it)
    let m; try { m = await measure(page); } catch { dirty = true; continue; }
    const fresh1 = (k) => (m[k] || []).filter((x) => !(base[k] || []).includes(x));
    if (m.over > 0 && !(base.over > 0)) add("block", "overflow", run, step, `page scrolls sideways by ${m.over}px after pressing "${ctl.label}" on ${S.name}`);
    if (fresh1("outside").length) add("block", "outside", run, step, `past the screen edge after pressing "${ctl.label}" on ${S.name}: ${fresh1("outside").join(" · ")}`);
    for (const [k, word] of [["overlaps", "controls overlap"], ["wraps", "label on two lines"], ["clipped", "text cut off"], ["orphans", "a control on a line of its own"], ["bleed", "wider than the content column"]])
      if (fresh1(k).length) add("warn", { overlaps: "overlap", wraps: "wrap", clipped: "clip", orphans: "orphan", bleed: "bleed" }[k], run, step, `${word} after pressing "${ctl.label}" on ${S.name}: ${fresh1(k).join(" · ")}`);
    if (["screen", "url", "pop", "page", "ls", "theme"].some((k) => b[k] !== a[k]) || opened) dirty = true; else base = m;   // a problem is told once, by the press that made it
  }
  if (!n && list.some((x) => !x.href)) add("warn", "logic", run, "-", `no control on ${S.name} could be pressed`);
  await ctx.close();
}

module.exports = { findings, add, measure, judgeStep, judgeRun, govRoute, JOURNEYS, STATES, RECS, UA, BRIDGE, QUIET_BRIDGE, nav, tap, tapIf, check, settle, isCar, back };

if (require.main === module) (async () => {
  const engine = require("playwright")[ENGINE];
  if (!engine || !["chromium", "webkit"].includes(ENGINE)) { console.error(`ui-flows: --engine is chromium or webkit, not ${ENGINE}`); process.exit(2); }
  fs.mkdirSync(path.join(OUT, "shots"), { recursive: true });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  // as in the app on a phone: a web view on Android enlarges letters under 8px
  const browser = await engine.launch(ENGINE === "chromium" ? { args: ["--blink-settings=minimumFontSize=8,minimumLogicalFontSize=8"] } : {});
  const jobs = [];
  for (const dev of DEVICES) for (const th of THEMES) for (const st of Object.keys(STATES)) for (const J of JOURNEYS) {
    if (J.when && !J.when({ state: st, dev })) continue;
    // a journey made for one state runs in it alone; error paths once per device and theme; the owner's state walks the tour
    if (J.only ? st !== J.only : (J.once && st !== "one") || (st === "owner" && J.name !== "tour")) continue;
    if (J.web && dev.ua === "app") continue;
    if (J.app && dev.ua !== "app") continue;
    if (dev.only ? !dev.only.includes(J.name) : J.devOnly) continue;   // a device for one journey, a journey for its own device
    if (th === "dark" && !/^(tour|check|saved|owner)$/.test(J.name)) continue;   // dark: the screens themselves, not every path again
    const key = `${J.name}/${st}/${dev.id}/${th}`; if (FILTER && !FILTER.test(key)) continue;
    jobs.push(() => runJourney(browser, dev, th, st, J).catch((e) => add("block", "error", key, "-", "run crashed: " + e.message.slice(0, 160))));
  }
  for (const dev of DEVICES) if (DEAD_ON.includes(dev.id) && !(FILTER && !FILTER.test(`not-up/empty/${dev.id}/light`))) jobs.push(() => runDead(browser, dev).catch((e) => add("block", "error", `not-up/empty/${dev.id}/light`, "-", "run crashed: " + e.message.slice(0, 160))));
  for (const dev of DEVICES) if (EARLY_ON.includes(dev.id) && !(FILTER && !FILTER.test(`early-press/empty/${dev.id}/light`))) jobs.push(() => runEarly(browser, dev).catch((e) => add("block", "error", `early-press/empty/${dev.id}/light`, "-", "run crashed: " + e.message.slice(0, 160))));
  for (const dev of DEVICES) if (PHOTO_ON.includes(dev.id) && !(FILTER && !FILTER.test(`photo/empty/${dev.id}/light`))) jobs.push(() => runPhoto(browser, dev).catch((e) => add("block", "error", `photo/empty/${dev.id}/light`, "-", "run crashed: " + e.message.slice(0, 160))));
  const nJ = jobs.length;
  if (!NO_SWEEP) for (const [id, st] of SWEEP_RUNS) for (const S of SWEEP) {
    const dev = DEVICES.find((d) => d.id === id), key = `sweep:${S.name}/${st}/${id}`;
    if (!dev || (FILTER && !FILTER.test(key))) continue;
    jobs.push(() => runSweep(browser, dev, st, S).catch((e) => add("block", "error", key, "-", "sweep crashed: " + e.message.slice(0, 160))));
  }
  console.log(`ui-flows: ${nJ} journeys, ${jobs.length - nJ} screens to sweep`);
  let i = 0; const t0 = Date.now();
  const worker = async () => { while (i < jobs.length) await jobs[i++](); };
  await Promise.all(Array.from({ length: Math.min(4, require("node:os").cpus().length) }, worker));
  await browser.close(); server.close();
  fs.writeFileSync(path.join(OUT, "findings.json"), JSON.stringify(findings, null, 1));
  // one line per distinct problem, with how many runs hit it and one example run
  const groups = {};
  for (const f of findings) { const k = f.sev + "|" + f.kind + "|" + f.step + "|" + f.msg.replace(/\d+px|\d+\.\d+|x=\d+|w=\d+|\[[\d,]+\]|[\d,]{6,}/g, "#"); (groups[k] = groups[k] || { ...f, n: 0, runs: [] }).n++; groups[k].runs.push(f.run); }
  const list = Object.values(groups).sort((a, b) => (a.sev === b.sev ? b.n - a.n : a.sev === "block" ? -1 : 1));
  for (const g of list) console.log(`${g.sev === "block" ? "::error::" : "::warning::"}${NO_FONTS ? "(fallback font) " : ""}${ENGINE === "webkit" ? "(Safari's engine) " : ""}[${g.kind}] ${g.step}: ${g.msg} (${g.n}x, e.g. ${g.runs[0]})`);
  const blocks = findings.filter((f) => f.sev === "block").length;
  console.log(`ui-flows${ENGINE === "webkit" ? " (Safari's engine)" : ""}: ${nJ} journeys and ${jobs.length - nJ} swept screens (${tally.pressed} presses, ${tally.links} links) in ${Math.round((Date.now() - t0) / 1000)} s, ${blocks} blocking, ${findings.length - blocks} warnings, ${list.length} distinct${ENGINE === "webkit" ? `, ${tally.cut} loads the network cut` : ""}`);
  process.exit(blocks ? 1 : 0);
})();
