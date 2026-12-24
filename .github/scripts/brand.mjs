// The site's one source of colours, text sizes and fonts (site design review of 20.12.2026, recommendation 4; Dudu chose all seven).
// The generators import it: site-footer.mjs (footer, header, plate field), pages.mjs, landing.mjs, magazine-page.mjs and og-image.mjs.
// index.html cannot import it, because the app bundles that page as it is, so the page keeps a copy in its :root and its @font-face
// rules, and brand-check.mjs fails the UI guardian when the two differ. To change a colour, size or font: change it here, then in
// index.html, and run `node .github/scripts/brand-check.mjs`.

// Colours. These are the home page's own values (the app's), so the home stays as it is and the other pages come to it.
export const COLOR = {
  light: {bg: "#f2f4f8", card: "#ffffff", fg: "#151a24", muted: "#4a5465", line: "#e3e7ee", soft: "#f5f7fa", accent: "#2457c5", accentFg: "#ffffff", tint: "#e2ecfd", band: "#ffffff", bandFg: "#151a24", bandMuted: "#5d6676"},
  dark: {bg: "#0e121a", card: "#1c2330", fg: "#e9edf3", muted: "#aab3c3", line: "#2b3444", soft: "#262f3e", accent: "#7ea3f2", accentFg: "#0e121a", tint: "#182338", band: "#121722", bandFg: "#ffffff", bandMuted: "#8d98ad"},
  logo: "#FFC400",      // the logo tile only
  plate: "#f6c500",     // the plate and the short yellow lines, the same in both themes
  plateInk: "#111111",  // the digits on the plate
  plateEdge: "#0b0b0b", // the plate's black rim
  il: "#1d4ea8",        // the plate's IL strip only
};
// One card style for every page: the home's card (no border; a soft shadow in light, a faint ring in dark), corners of 16 px.
export const SHADOW = {light: "0 1px 2px rgba(20,30,50,.06),0 2px 8px rgba(20,30,50,.04)", dark: "0 0 0 1px rgba(255,255,255,.05)"};
export const RADIUS = {card: "16px"};

// Six text sizes, in px at the browser's default 16 px: a note or source line, a small label, body text, a card title, a section
// title and a page title. Pages write them in rem (SIZE), so a reader's larger default text grows them too. The plate and the
// numbers in the plate's typeface (tiles, the scale) keep sizes of their own, listed in ui-contract.json as component sizes.
export const SIZE_PX = {note: 13, label: 14, body: 16, card: 18, section: 22, page: 28};
export const SIZE = Object.fromEntries(Object.entries(SIZE_PX).map(([k, v]) => [k, `${v / 16}rem`]));

// Fonts: Assistant for text, IBM Plex Mono for the plate and numbers. Only the weights below are loaded; ask for one of them, because
// a weight that is not loaded is drawn by the browser (smeared) or swapped for another. Plex Mono 600 is the plate's digits and the
// tiles' numbers, 500 is running monospace text (dates, chassis numbers). Open Font License, from @fontsource.
export const FONT = {
  body: '"Assistant",system-ui,"Segoe UI",Arial,sans-serif',
  num: '"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace',
};
export const WEIGHTS = {Assistant: [400, 700, 800], "IBM Plex Mono": [500, 600]};
const RANGE = {
  hebrew: "U+0307-0308,U+0590-05FF,U+200C-2010,U+20AA,U+25CC,U+FB1D-FB4F",
  latin: "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD",
};
const SUBSETS = {Assistant: ["hebrew", "latin"], "IBM Plex Mono": ["latin"]};
const SLUG = {Assistant: "assistant", "IBM Plex Mono": "ibm-plex-mono"};
// every font file, in the order index.html declares them: [family, weight, subset, file name]
export const FONT_FILES = Object.entries(WEIGHTS).flatMap(([family, ws]) => ws.flatMap((w) => SUBSETS[family].map((sub) => [family, w, sub, `${SLUG[family]}-${sub}-${w}-normal.woff2`])));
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
    .join("");
}

// The colour tokens as CSS custom properties, under the same names index.html uses: light in :root, dark for the system setting
// and for the page's own switch (data-theme), as index.html does.
export function themeCss() {
  const v = (t) => `--bg:${t.bg};--card:${t.card};--fg:${t.fg};--muted:${t.muted};--line:${t.line};--soft:${t.soft};--accent:${t.accent};--accent-fg:${t.accentFg};--band-tint:${t.tint};--band:${t.band};--band-fg:${t.bandFg};--band-muted:${t.bandMuted}`;
  const common = `--plate:${COLOR.plate};--plate-ink:${COLOR.plateInk};--il:${COLOR.il};--f-body:${FONT.body};--f-num:${FONT.num}`;
  const dark = `${v(COLOR.dark)};--shadow:${SHADOW.dark};color-scheme:dark`;
  return `:root{${v(COLOR.light)};${common};--shadow:${SHADOW.light};color-scheme:light}`
    + `@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){${dark}}}:root[data-theme="dark"]{${dark}}`;
}
