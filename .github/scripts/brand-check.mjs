// Keeps index.html and the pages kept by hand on the site's one source of colours, text sizes and fonts (brand.mjs; site design review
// 20.12.2026, recommendation 4).
// The app bundles index.html as it is, so the page carries its own copy of the values: this check fails when the copy and brand.mjs
// differ, when the page asks for a font weight that is not loaded (the browser then smears or swaps the letters), or when a text size
// is off the six-size scale. Run from the repo root: node .github/scripts/brand-check.mjs. The UI guardian runs it on every change.
import fs from "node:fs";
import {COLOR, SHADOW, SIZE, FONT, FONT_FILES, LOCAL_FACE, WEIGHTS, offScale} from "./brand.mjs";

const html = fs.readFileSync("index.html", "utf8");
const contract = JSON.parse(fs.readFileSync("ui-contract.json", "utf8"));
const errors = [];
const fail = (msg) => { errors.push(msg); console.log(`::error file=index.html::${msg}`); };
const hex = (v) => { const m = String(v).trim().toLowerCase().match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/); return m ? (m[1].length === 3 ? "#" + [...m[1]].map((c) => c + c).join("") : "#" + m[1]) : String(v).trim().replace(/\s+/g, " "); };
const vars = (block) => Object.fromEntries([...block.matchAll(/(--[\w-]+)\s*:\s*([^;}]+)/g)].map((m) => [m[1], m[2].trim()]));
const NAME = {bg: "--bg", card: "--card", fg: "--fg", muted: "--muted", line: "--line", soft: "--soft", accent: "--accent", accentFg: "--accent-fg", tint: "--band-tint", band: "--band", bandFg: "--band-fg", bandMuted: "--band-muted", stage: "--stage", stage2: "--stage2", mark: "--k"};
const compare = (where, got, want) => { for (const [k, v] of Object.entries(want)) if (!(k in got)) fail(`${where}: ${k} is missing (brand.mjs has ${v})`); else if (hex(got[k]) !== hex(v)) fail(`${where}: ${k} is ${got[k]}, brand.mjs has ${v}`); };
const themed = (t) => Object.fromEntries(Object.entries(NAME).map(([k, n]) => [n, t[k]]));

// --- 1. colours, shadow and font families in the page's :root, for light and both dark switches
const light = html.match(/:root\{([^}]*)\}/), darkMedia = html.match(/@media \(prefers-color-scheme:dark\)\{:root:not\(\[data-theme="light"\]\)\{([^}]*)\}\}/), darkAttr = html.match(/:root\[data-theme="dark"\]\{([^}]*)\}/);
if (!light || !darkMedia || !darkAttr) fail("the :root colour blocks were not found (light, dark by system setting, dark by the page's switch)");
else {
  compare(":root", vars(light[1]), {...themed(COLOR.light), "--plate": COLOR.plate, "--plate-ink": COLOR.plateInk, "--il": COLOR.il, "--shadow": SHADOW.light, "--f-body": FONT.body, "--f-num": FONT.num});
  for (const [where, m] of [["dark (system setting)", darkMedia], ["dark (page switch)", darkAttr]]) compare(where, vars(m[1]), {...themed(COLOR.dark), "--shadow": SHADOW.dark});
}
// the PDF/share report draws in light colours on purpose (its fonts are its own): its colours must still be the brand's
const report = html.match(/\.report\{([^}]*)\}/);
if (report) { const r = vars(report[1]), want = {...themed(COLOR.light), "--plate": COLOR.plate, "--plate-ink": COLOR.plateInk, "--il": COLOR.il}; compare(".report", r, Object.fromEntries(Object.entries(want).filter(([k]) => k in r))); }

// --- 2. fonts: the page declares, preloads and precaches exactly brand.mjs's files, and the files are in lib/fonts
const faces = [...html.matchAll(/@font-face\{font-family:"([^"]+)";[^}]*?font-weight:(\d+);[^}]*?src:url\(lib\/fonts\/([^)]+)\)/g)].map((m) => `${m[1]} ${m[2]} ${m[3]}`);
const want = FONT_FILES.map(([f, w, , file]) => `${f} ${w} ${file}`);
if (faces.join("|") !== want.join("|")) fail(`@font-face rules differ from brand.mjs. Page: ${faces.join(", ")} | brand.mjs: ${want.join(", ")}`);
if (!html.includes(LOCAL_FACE)) fail("the face that stands in for Barlow (brand.mjs LOCAL_FACE) is missing from the page or differs: without it the system's wider figures run off the plate on a slow first visit");
const preloads = [...html.matchAll(/<link rel="preload" href="lib\/fonts\/([^"]+)"/g)].map((m) => m[1]).sort();
const files = FONT_FILES.map((f) => f[3]).sort();
if (preloads.join("|") !== files.join("|")) fail(`font preloads differ from brand.mjs's files. Preloaded: ${preloads.join(", ")}`);
const sw = fs.readFileSync("sw.js", "utf8");
for (const f of files) {
  if (!fs.existsSync(`lib/fonts/${f}`)) fail(`lib/fonts/${f} is missing`);
  if (!sw.includes(`"/lib/fonts/${f}"`)) fail(`sw.js does not precache /lib/fonts/${f} (the website would not draw it offline)`);
}

// --- 3. every weight the page asks for is loaded: the figures family where a rule names it, the text family everywhere else
const [TEXT, NUM] = Object.keys(WEIGHTS);   // brand.mjs lists the text family first
const styleOf = (page) => [...page.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join("\n");
// the inline style="..." values, which the size check reads too (business/index.html kept two headings at 1.05rem there, 20.12)
const inlineOf = (page) => [...page.matchAll(/\sstyle="([^"]*)"/g)].map((m) => m[1]).join(";\n");
const css = styleOf(html);
const isNum = (body) => new RegExp(`(?<![-\\w])font\\s*:[^;]*(?:f-num|${NUM}|monospace)|font-family\\s*:[^;]*(?:f-num|${NUM}|monospace)`).test(body);
const isOther = (body) => /font-family\s*:[^;]*\b(?:Arial|serif)\b/.test(body) && !new RegExp(`f-body|${TEXT}`).test(body);
// the rules (and inline styles) asking a weight that loaded does not have; loaded: {family: [weights]}
function unloadedWeights(page, pageCss, loaded) {
  const bad = new Map();
  for (const m of pageCss.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const [sel, body] = [m[1].trim().split("\n").pop(), m[2]];
    if (/@font-face/.test(sel) || isOther(body)) continue;
    const family = isNum(body) ? NUM : TEXT;
    for (const w of [...body.matchAll(/font-weight\s*:\s*(\d{3})/g), ...body.matchAll(/(?<![-\w])font\s*:\s*(?:italic\s+)?(\d{3})\b/g)].map((x) => +x[1])) {
      if (!(loaded[family] || []).includes(w)) bad.set(`${sel} (${family} ${w})`, 1);
    }
  }
  for (const m of page.matchAll(/style="[^"]*font-weight\s*:\s*(\d{3})/g)) if (!(loaded[TEXT] || []).includes(+m[1])) bad.set(`an inline style (${TEXT} ${m[1]})`, 1);
  return [...bad.keys()];
}
for (const k of unloadedWeights(html, css, WEIGHTS)) fail(`a font weight that is not loaded: ${k}. Loaded: ${Object.entries(WEIGHTS).map(([f, ws]) => `${f} ${ws.join("/")}`).join(", ")}`);

// --- 4. text sizes: the six sizes, or a component size the contract lists (the plate, the numbers in the plate's typeface)
const six = Object.values(SIZE).map((v) => parseFloat(v)), comp = contract.scales.componentRem || [];
if ([...contract.scales.fontRem].sort().join("|") !== [...six].sort().join("|")) fail(`ui-contract.json scales.fontRem (${contract.scales.fontRem.join(", ")}) differs from brand.mjs SIZE (${six.join(", ")})`);
const scaleText = Object.entries(SIZE).map(([k, s]) => `${s} (${k})`).join(", ");
for (const [v, n] of offScale(css + "\n" + inlineOf(html), comp)) fail(`text size ${v}rem (${n}x) is off the scale: use ${scaleText}`);

// --- 5. the pages kept by hand (the generated pages come from SEO's generators, which take brand.mjs directly): the brand colours they
// declare, only brand.mjs's font files, every weight they ask for declared on the page, and the six sizes
const HAND_KEPT = ["privacy.html", "terms/index.html", "accessibility/index.html", "business/index.html", "about/index.html", "sources/index.html"];
for (const p of HAND_KEPT) {
  const page = fs.readFileSync(p, "utf8"), pageCss = styleOf(page);
  const pfail = (msg) => { errors.push(`${p}: ${msg}`); console.log(`::error file=${p}::${msg}`); };
  for (const m of pageCss.matchAll(/:root\{([^}]*)\}/g)) {
    const dark = /color-scheme\s*:\s*dark/.test(m[1]), t = dark ? COLOR.dark : COLOR.light, want = {...themed(t), "--ac": t.accent, "--tile": t.soft, "--shadow": dark ? SHADOW.dark : SHADOW.light};
    for (const [k, v] of Object.entries(vars(m[1]))) if (k in want && hex(v) !== hex(want[k])) pfail(`${k} is ${v} in the ${dark ? "dark" : "light"} colours, brand.mjs has ${want[k]}`);
  }
  const declared = {};
  for (const m of pageCss.matchAll(/@font-face\{font-family:"([^"]+)";[^}]*?font-weight:(\d+);[^}]*?src:url\(([^)]+)\)/g)) {
    const file = m[3].split("/").pop();
    if (!FONT_FILES.some(([f, w, , name]) => f === m[1] && String(w) === m[2] && name === file)) pfail(`@font-face ${m[1]} ${m[2]} (${file}) is not one of brand.mjs's files`);
    (declared[m[1]] ||= []).push(+m[2]);
  }
  for (const k of unloadedWeights(page, pageCss, declared)) pfail(`a font weight the page does not declare: ${k}. Declared: ${Object.entries(declared).map(([f, ws]) => `${f} ${[...new Set(ws)].join("/")}`).join(", ")}`);
  for (const [v, n] of offScale(pageCss + "\n" + inlineOf(page), comp)) pfail(`text size ${v}rem (${n}x) is off the scale: use ${scaleText}`);
}

console.log(errors.length ? `brand-check: ${errors.length} problem(s)` : `brand-check: ok (colours in light, dark and the report; ${files.length} font files; weights; ${six.length} text sizes + ${comp.length} component sizes; ${HAND_KEPT.length} hand-kept pages)`);
process.exit(errors.length ? 1 : 0);
