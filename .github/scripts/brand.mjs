// The site's one source of colours, text sizes and fonts (site design review of 20.12.2026, recommendation 4; Dudu chose all seven).
// The generators import it: site-footer.mjs (footer, header, plate field), pages.mjs, landing.mjs, magazine-page.mjs and og-image.mjs.
// index.html cannot import it, because the app bundles that page as it is, so the page keeps a copy in its :root and its @font-face
// rules, and brand-check.mjs fails the UI guardian when the two differ. To change a colour, size or font: change it here, then in
// index.html, and run `node .github/scripts/brand-check.mjs`.

// Colours. These are the home page's own values (the app's), so the home stays as it is and the other pages come to it.
export const COLOR = {
  light: {bg: "#ffffff", card: "#ffffff", fg: "#1c1c1a", muted: "#66655f", line: "#e8e8e5", soft: "#f5f5f3", accent: "#1c1c1a", accentFg: "#ffffff", tint: "#ffe48c", band: "#ffffff", bandFg: "#1c1c1a", bandMuted: "#66655f", stage: "#dbe5ee", stage2: "#ebf1f5", mark: "#2b5a94"},
  dark: {bg: "#141413", card: "#141413", fg: "#f1f0ec", muted: "#a9a79e", line: "#353533", soft: "#20201e", accent: "#f1f0ec", accentFg: "#1c1c1a", tint: "#141413", band: "#141413", bandFg: "#f1f0ec", bandMuted: "#a9a79e", stage: "#1d2833", stage2: "#25323e", mark: "#79a7e0"},
  logo: "#FFC400",      // the logo tile only
  plate: "#ffcb2f",     // the plate, and the wash of the first screen: yellow means the plate and nothing else
  plateDark: "#f3bd26", // the same plate on the dark theme
  plateHi: "#ffd655", plateLo: "#f8bd1c",   // its upper and lower edge: a real plate is not one flat yellow
  plateInk: "#1d1c18",  // the digits on the plate and its thin inner line
  plateEdge: "#1d1c18", // a page that draws the plate with a rim uses the digits' ink
  il: "#1a5099",        // the plate's IL strip only
};
// stage, stage2: the pale band under a drawn car and the panel of a main figure, a gradient from the first to the second. mark: icons and bars.
// No cards and no shadows: a section is white space, a title and a hairline (COLOR.line). Corners of 16 px where a box is needed, 20 for a panel.
export const SHADOW = {light: "none", dark: "none"};
export const RADIUS = {card: "16px", panel: "20px", pill: "999px"};

// Six text sizes, in px at the browser's default 16 px: a note or source line, a small label, body text, a card title, a section
// title and a page title. Pages write them in rem (SIZE), so a reader's larger default text grows them too. The plate and the
// numbers in the plate's typeface (tiles, the scale) keep sizes of their own, listed in ui-contract.json as component sizes.
export const SIZE_PX = {note: 13, label: 14, body: 16, card: 18, section: 22, page: 28};
export const SIZE = Object.fromEntries(Object.entries(SIZE_PX).map(([k, v]) => [k, `${v / 16}rem`]));

// Fonts: Google Sans for text, Barlow for the plate and for figures. Two weights, 400 and 500; ask for one of them, because a weight
// that is not loaded is drawn by the browser (smeared) or swapped for another. Barlow's file holds figures, capitals and signs only
// ("figures"), every digit on the same width (tnum), as on a real plate. Both under the Open Font License.
export const FONT = {
  body: '"Google Sans",system-ui,"Segoe UI",Arial,sans-serif',
  num: '"Barlow","Figures","Google Sans",system-ui,sans-serif',
};
export const WEIGHTS = {"Google Sans": [400, 500], Barlow: [400, 500]};
const RANGE = {
  hebrew: "U+0307-0308,U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F",
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
  figures: "U+0020-005A,U+00A0,U+00D7,U+2013-2014,U+2022,U+2212",
};
const SUBSETS = {"Google Sans": ["hebrew", "latin"], Barlow: ["figures"]};
const SLUG = {"Google Sans": "google-sans", Barlow: "barlow"};
// every font file, in the order index.html declares them: [family, weight, subset, file name]
export const FONT_FILES = Object.entries(WEIGHTS).flatMap(([family, ws]) => ws.flatMap((w) => SUBSETS[family].map((sub) => [family, w, sub, `${SLUG[family]}-${sub}-${w}-normal.woff2`])));
// "Figures" draws the plate and the numbers until Barlow is there, or when font-display:optional skips it on a first visit over a slow line:
// Arial, narrowed to Barlow's width and set on its line. The system figures of an iPhone or a Mac are a fifth wider and run off the plate.
export const LOCAL_FACE = `@font-face{font-family:"Figures";font-style:normal;font-weight:400 500;src:local("Arial"),local("ArialMT"),local("Liberation Sans"),local("Roboto");size-adjust:96%;ascent-override:104%;descent-override:21%;line-gap-override:0%;unicode-range:${RANGE.figures}}`;
// The text sizes in a page's css that are off the six, as a Map from size to count. componentRem: sizes a page may keep for a component
// (index.html: the plate and the numbers in the plate's typeface, ui-contract.json scales.componentRem). Sizes inside clamp() or calc() are
// not read. brand-check.mjs runs it on index.html and the pages kept by hand; a generator can run it on what it writes.
export function offScale(css, componentRem = []) {
  const six = Object.values(SIZE).map((v) => parseFloat(v)), off = new Map();
  for (const m of css.matchAll(/(?:font-size\s*:\s*|(?<![-\w])font\s*:\s*(?:(?:italic|normal|\d{3})\s+)*)(\d*\.?\d+)rem\b/g)) {
    const v = parseFloat(m[1]);
    if (!six.includes(v) && !componentRem.includes(v)) off.set(m[1], (off.get(m[1]) || 0) + 1);
  }
  return off;
}

// @font-face rules for a page. base: where lib/fonts is served from (the generated pages use the full address). only: a list of
// "Family weight" strings, to declare just what a page uses (an unused face costs nothing, but a short list is easier to read).
export function fontFaces({base = "https://luchit.app/lib/fonts/", only} = {}) {
  return FONT_FILES.filter(([f, w]) => !only || only.includes(`${f} ${w}`))
    .map(([f, w, sub, file]) => `@font-face{font-family:"${f}";font-style:normal;font-weight:${w};font-display:optional;src:url(${base}${file}) format("woff2");unicode-range:${RANGE[sub]}}`)
    .join("") + (!only || only.some((f) => f.startsWith("Barlow ")) ? LOCAL_FACE : "");
}

// The colour tokens as CSS custom properties, under the same names index.html uses: light in :root, dark for the system setting
// and for the page's own switch (data-theme), as index.html does.
export function themeCss() {
  const v = (t) => `--bg:${t.bg};--card:${t.card};--fg:${t.fg};--muted:${t.muted};--line:${t.line};--soft:${t.soft};--accent:${t.accent};--accent-fg:${t.accentFg};--band-tint:${t.tint};--band:${t.band};--band-fg:${t.bandFg};--band-muted:${t.bandMuted};--stage:${t.stage};--stage2:${t.stage2};--k:${t.mark}`;
  const common = `--plate:${COLOR.plate};--plate-ink:${COLOR.plateInk};--il:${COLOR.il};--f-body:${FONT.body};--f-num:${FONT.num}`;
  const dark = `${v(COLOR.dark)};--plate:${COLOR.plateDark};--shadow:${SHADOW.dark};color-scheme:dark`;
  return `:root{${v(COLOR.light)};${common};--shadow:${SHADOW.light};color-scheme:light}`
    + `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`;
}
