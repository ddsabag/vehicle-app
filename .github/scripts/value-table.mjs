// Builds the counts the value estimate reads (index.html modelDemand): the key "val" inside modelstats.json. Public counts alone, from the
// Ministry of Transport's catalogue as catalog-build.mjs publishes it every day (branch catalog-data). No price of any source goes in.
//   val = {u: the catalogue's date, k: {"tozeret_cd|KINUY": line}, l: [[rec, petrol, hybrid, electric], ...]}
//   rec       cars of the model line that went on the road in the last 36 months, a year
//   petrol    (and diesel, gas), hybrid (and plug-in), electric: 0 when the line has none, else
//             [the same with this drive, the first model year with any, its cars, the next year's, ...]
// Private models only: the page gives a commercial one no counts. Cars taken off the road are counted too: it is how many were sold that says how common
// a model year is. A model line is what a buyer calls one model: the app's own folded name (normModel, modelBase, read from index.html so the two never
// drift apart) with body and version endings cut by LINES, whatever the factory country, body, drive or trim.
//   node .github/scripts/value-table.mjs <catalogue dir>           checks the table against the published one and writes out/val.json
//   node .github/scripts/value-table.mjs <catalogue dir> --merge   and out/modelstats.json: the published statistics with the new table
//   node .github/scripts/value-table.mjs --selftest                offline check of the names (daily, data-guard.yml)
// SKIP_GATE=1 writes the table even when the check finds it incomplete or far off the published one.
import fs from "node:fs";
import path from "node:path";

const Y0 = 1996;                              // the first model year the ministry prices
const MIN_NAME = 5, MIN_LINE = 50;            // cars on the road: a rarer name or line is left out, and the page reads it as "hardly any"

/* the page's own naming: the maker as shown (rowMake) and the folded family name of a model */
export function loadNames(file = "index.html") {
  const html = fs.readFileSync(file, "utf8"), at = (k, from = 0) => { const i = html.indexOf(k, from); if (i < 0) throw new Error("not in index.html: " + k); return i; };
  const cut = (a, b) => { const i = at(a); return html.slice(i, at(b, i)); };
  const src = [html.slice(at("const MAKE_ALIASES = {"), at("};", at("const MAKE_ALIASES = {")) + 2), cut("const COUNTRIES = [", "const rowModel ="), cut("const NOISE_TOKENS", "const LATIN_MAKERS"),
    cut("const LATIN_MAKERS", "const familyName =")].join("\n");
  return new Function(src + "\nreturn {maker: (nm, eretz) => rowMake({tozeret_nm: nm, tozeret_eretz_nm: eretz}), base: kinuy => modelBase(cleanModelName(normModel(kinuy)))};")();
}

/* what the folding leaves apart, and the names the register spells in more than one way: [the start of the folded name, the line's name when it is not
   the first group] */
const LINES = {
  "BMW": [[/^M?(\d)\d\d/, m => "SERIES" + m], [/^(X\d|Z\d|IX\d?|I\d)/]],
  "מרצדס-בנץ": [[/^([A-Z]{1,3})\d{2,3}/, m => "CLASS" + m]],
  "לקסוס": [[/^([A-Z]{2})\d/]],
  "וולבו": [[/^(E?[XCVS]+\d0)/]],
  "פיג'ו": [[/^E?(\d{3,4})/]],
  "אאודי": [[/^(?:AUDI)?([AQ]\d)/]],
  "פיאט": [[/^(?:FIAT)?(500[XL]?|[A-Z]+)/]],
  "טסלה": [[/^(MODEL[3SXY])/]],
  "MG": [[/^(MG\d+|ZSEV|ZS|EHS|HS|S\d)/, {ZSEV: "ZS", EHS: "HS"}]],   // MG350 and MG550 are cars of their own, not an MG3 and an MG5
  "צ'רי": [[/^(TIGGO\d|FX|ARRIZO\d)/]],
  "מזדה": [[/^(?:MAZDA)?(323LANTIS|LANTIS323|\d|CX\d+|BT50|MX5)/, {"323LANTIS": "LANTIS323"}]],
  "יונדאי": [[/^(IONIQ\d|I\d0|I\d5|IX35|TUCSON|TOCSON|KONA|ELANTRA|SANTAFE|ACCENT|SONATA|VENUE|BAYON)/, {TOCSON: "TUCSON"}]],
  "רנו": [[/^(GRANDCOUPE|MEGANE|CLIO|CAPTUR|KADJAR|FLUENCE|SCENIC|GRANDSCENIC|KANGOO|ARKANA|KOLEOS|ZOE)/, {GRANDCOUPE: "MEGANE"}]],
  "קיה": [[/^(EV\d|NIRO|PICANT|SPORTAGE|CEED|STONIC|RIO|RI0|FORTE|SORENT[O0]|SELTOS|CARNIVAL|OPTIMA|SOUL|XCEED)/, {RI0: "RIO", PICANT: "PICANTO", SORENT0: "SORENTO"}]],
  "סקודה": [[/^(OCTAV|SUPERB|FABIA|KAROQ|KAMIQ|KODIAQ|SCALA|RAPID|ENYA|ROOMSTER|YETI|CITIGO|ELROQ)/]],
  "טויוטה": [[/^(COROLLACROSS|COROLLA|YARISCROSS|YARIS|RAV4|CHR|AURIS|PRIUSPLUS|PRIUSV|PRIUS|CAMRY|BZ4X|AYGOX|AYGO|VERSO|AVENSIS|HIGHLANDER|SIENNA|LANDCR|CRIUSER)/, {LANDCR: "CRUISER", CRIUSER: "CRUISER"}]],
  "הונדה": [[/^(CIVIC|JAZZ|CRV|HRV|ACCORD|INSIGHT|ENY1)/]],
  "סובארו": [[/^(IMPREZA|F[O0]RESTER|XV|OUTBACK|CROSSTREK|B[34]|SOLTERRA)/, {F0RESTER: "FORESTER"}]],
  "פולקסווגן": [[/^(GOLFPLUS|GOLF|POLO|TIGUAN|PASSAT|JETTA|TCROSS|TROC|TOUAREG|TOURAN|CADDY|ID\d|UP)/]],
  "מיצובישי": [[/^(LANCER|OUTLANDER|ASX|ATTRAGE|SPACESTAR|ECLIPSECROSS|GRANDIS|PAJERO|COLT)/]],
  "סוזוקי": [[/^(SWIFT|BALENO|IGNIS|VITARA|GRANDVITARA|SX4CROSSOVER|SX4|SCROSS|CROSSOVER|ALTO|SPLASH|CELERIO|JIMNY|ACROSS|SWACE)/]],
  "סיאט": [[/^(IBIZA|LEON|ARONA|ATECA|TARRACO|TOLEDO|ALTEA)/]],
  "סיטרואן": [[/^(C\dAIRCROSS|C4CACTUS|C\d(?:GD)?PICASSO|C4SPACETOURER|C\d|DS\d|BERLINGO|AMI)/, {C4GDPICASSO: "C4PICASSO"}]],   // the C4X is the C4 with a boot, and stays with it
  "פורד": [[/^(FOCUS|FIESTA|KUGA|PUMA|MONDE|EDGE|EXPLORER|MUSTANG|ECOSPORT|BMAX|CMAX|SMAX|TRANSIT)/]],
  "אופל": [[/^(ASTRA|CORSA|MOKKA|CROSSLAND|GRANDLAND|INSIGNIA|ZAFIRA|COMBO|ADAM|KARL|MERIVA)/]],
  "שברולט": [[/^(SPARK|CRUZE|AVEO|TRAX|MALIBU|TRAVERSE|EQUINOX|SONIC|ORLANDO|OPTRA|CAPTIVA|TRAILBLAZER|VOLT|BOLT|IMPALA|CAMARO)/]],
  "ניסאן": [[/^(QASHQAI|JUKE|XTRAIL|MICRA|LEAF|SENTRA|TIIDA|NOTE|ARIYA|ALMERA|NAVARA)/]],
  "דאצ'יה": [[/^(DUSTER|SANDERO|JOGGER|LOGANMCV|LOGAN|LODGY|DOKKER|SPRING|BIGSTER)/]],
  "BYD": [[/^(ATTO\d|DOLPHINSURF|DOLPHIN|SEALION\d|SEALU|SEAL|HAN|TANG)/]],
  "ג'ילי": [[/^(GEOMETRYC|EX5|STARRAY|E5)/]],
  "ג'יפ": [[/^(COMPASS|RENEGADE|GRANDCH|GCHEROKEE|CHEROKEE|WRANGLER|AVENGER)/, {GRANDCH: "GRANDCHEROKEE", GCHEROKEE: "GRANDCHEROKEE"}]],
  "קרייזלר": [[/^(GRANDCH|GCHEROKEE)/, {GRANDCH: "GRANDCHEROKEE", GCHEROKEE: "GRANDCHEROKEE"}]],
};
export function lineOf(maker, base) {
  for (const [re, name] of LINES[maker] || []) { const m = base.match(re); if (m) return typeof name === "function" ? name(m[1]) : (name && name[m[1]]) || m[1]; }
  return base;
}
/* a model that goes on under another name: what sells today is the new name, and the old one is not a dropped model */
const RENAMED = {"יונדאי|I35": "יונדאי|ELANTRA", "יונדאי|IX35": "יונדאי|TUCSON", "טויוטה|AURIS": "טויוטה|COROLLA", "סובארו|XV": "סובארו|CROSSTREK", "סוזוקי|SX4CROSSOVER": "סוזוקי|SCROSS", "סוזוקי|CROSSOVER": "סוזוקי|SCROSS",
  "קרייזלר|GRANDCHEROKEE": "ג'יפ|GRANDCHEROKEE", "קרייזלר|WRANGLER": "ג'יפ|WRANGLER", "קרייזלר|COMPASS": "ג'יפ|COMPASS", "קרייזלר|RENEGADE": "ג'יפ|RENEGADE", "מרצדס-בנץ|CLASSML": "מרצדס-בנץ|CLASSGLE", "מרצדס-בנץ|CLASSGLK": "מרצדס-בנץ|CLASSGLC"};
/* the drive as the page tells it (driveType): 0 petrol, diesel or gas, 1 hybrid or plug-in, 2 electric */
const driveOf = tech => /חשמלי/.test(tech) ? 2 : /PLUG|היברידי/i.test(tech) ? 1 : 0;

/* rows: {cd, maker, base, name, code, type, year, tech, on, off} of the catalogue; when: the catalogue's date */
export function buildTable(rows, when) {
  const Y = when.getUTCFullYear(), part = (when - Date.UTC(Y, 0, 1)) / (Date.UTC(Y + 1, 0, 1) - Date.UTC(Y, 0, 1));
  // the last 36 months by model year: this year as far as it went, two whole years, and the rest of the year before them
  const yearly = o => ((o[Y + 1] || 0) + (o[Y] || 0) + (o[Y - 1] || 0) + (o[Y - 2] || 0) + (1 - part) * (o[Y - 3] || 0)) / 3;
  const lines = new Map(), names = new Map(), seen = new Set();
  for (const r of rows) {
    if (r.type !== "P" || !r.name || !(r.year >= Y0)) continue;
    const key = r.cd + "|" + r.code + "|" + r.year; if (seen.has(key)) continue; seen.add(key);   // the counts stand per model code and year, not per trim
    const id = r.maker + "|" + lineOf(r.maker, r.base), l = lines.get(id) || lines.set(id, {on: 0, all: {}, by: [{}, {}, {}]}).get(id), n = (r.on || 0) + (r.off || 0), d = l.by[driveOf(r.tech)];
    l.on += r.on || 0; l.all[r.year] = (l.all[r.year] || 0) + n; d[r.year] = (d[r.year] || 0) + n;
    const nk = r.cd + "|" + r.name.trim().toUpperCase(), nm = names.get(nk) || names.set(nk, {id, on: 0}).get(nk); nm.on += r.on || 0;
  }
  const round = x => { x = Math.round(x); if (x < 100) return x; const p = 10 ** (String(x).length - 2); return Math.round(x / p) * p; };   // two digits: a count works through a small power, half a percent at most
  const index = new Map(), k = {}, l = []; let cars = 0, held = 0;
  for (const n of names.values()) cars += n.on;
  for (const [nk, n] of [...names].sort((a, b) => b[1].on - a[1].on || (a[0] < b[0] ? -1 : 1))) {
    const line = lines.get(n.id); if (n.on < MIN_NAME || line.on < MIN_LINE) continue;
    held += n.on;
    if (!index.has(n.id)) {
      const next = lines.get(RENAMED[n.id]), row = [round(yearly(line.all) + (next ? yearly(next.all) : 0))];
      for (const d of line.by) {
        const ys = Object.keys(d).map(Number).filter(y => round(d[y])).sort((a, c) => a - c), a = [];
        for (let y = ys[0]; y <= ys[ys.length - 1]; y++) a.push(round(d[y] || 0));
        row.push(a.length ? [round(yearly(d)), ys[0], ...a] : 0);
      }
      while (row.length > 1 && !row[row.length - 1]) row.pop();
      index.set(n.id, l.length); l.push(row);
    }
    k[nk] = index.get(n.id);
  }
  return {table: {u: when.toISOString().slice(0, 10), k, l}, cars, held, on: Object.fromEntries([...names].map(([nk, n]) => [nk, n.on])), index};
}

/* every catalogue row, with the maker and the folded name as the page writes them */
export function readCatalogue(dir, names) {
  const rows = [], memo = new Map(), base = n => { if (!memo.has(n)) memo.set(n, names.base(n)); return memo.get(n); };
  for (const f of fs.readdirSync(path.join(dir, "c"))) {
    if (!f.endsWith(".json")) continue;
    const h = JSON.parse(fs.readFileSync(path.join(dir, "c", f), "utf8")), c = Object.fromEntries(h.cols.map((x, i) => [x, i])), maker = names.maker(h.n, h.eretz), sub = path.join(dir, "c", String(h.cd));
    for (const x of ["kinuy_mishari", "degem_cd", "sug_degem", "shnat_yitzur", "technologiat_hanaa_nm", "mispar_rechavim_pailim", "mispar_rechavim_le_pailim"]) if (!(x in c)) throw new Error(`${f}: no column ${x}`);
    if (!fs.existsSync(sub)) continue;
    for (const p of fs.readdirSync(sub)) for (const r of JSON.parse(fs.readFileSync(path.join(sub, p), "utf8")).rows) {
      const name = String(r[c.kinuy_mishari] || "");
      rows.push({cd: h.cd, maker, base: name ? base(name) : "", name, code: r[c.degem_cd], type: String(r[c.sug_degem] || "").trim().toUpperCase(), year: Number(r[c.shnat_yitzur]), tech: String(r[c.technologiat_hanaa_nm] || ""),
        on: Number(r[c.mispar_rechavim_pailim]) || 0, off: Number(r[c.mispar_rechavim_le_pailim]) || 0});
    }
  }
  return rows;
}

/* what would make the estimate jump for many cars at once: an incomplete catalogue, names that no longer meet, or counts far off the published table */
export function checkTable(b, prev) {
  const out = [], T = b.table, names = Object.keys(T.k), kept = b.cars ? b.held / b.cars : 0;
  if (!(b.cars > 2.5e6)) out.push(`${b.cars} private cars on the road, about 3.7 million expected`);
  if (kept < 0.98) out.push(`the table covers ${(kept * 100).toFixed(1)}% of the cars, 99.8% expected`);
  if (names.length < 1500 || T.l.length < 400) out.push(`${names.length} names in ${T.l.length} lines`);
  for (const id of ["טויוטה|COROLLA", "קיה|PICANTO", "יונדאי|TUCSON", "סקודה|OCTAV"]) { const i = b.index.get(id); if (i === undefined || !(T.l[i][0] > 100)) out.push(`${id}: ${i === undefined ? "not in the table" : `only ${T.l[i][0]} a year`}`); }
  if (prev && prev.k && prev.l) {
    const was = Object.keys(prev.k).length; if (names.length < 0.9 * was) out.push(`${names.length} names, ${was} before`);
    const moved = []; let w = 0;
    for (const n of names) { const p = prev.l[prev.k[n]]; if (!p) continue; const d = Math.abs(Math.log((T.l[T.k[n]][0] + 30) / (p[0] + 30))), on = b.on[n] || 0; moved.push([d, on]); w += on; }
    let s = 0; const far = moved.reduce((t, [d, on]) => t + (d > 0.4 ? on : 0), 0); moved.sort((a, c) => a[0] - c[0]); const mid = moved.find(([, on]) => (s += on) >= w / 2);
    if (!w || w < 0.9 * b.held) out.push(`only ${Math.round(w / b.held * 100)}% of the cars keep their name`);
    if (mid && mid[0] > 0.12) out.push(`the yearly counts moved by ${Math.round((Math.exp(mid[0]) - 1) * 100)}% for half of the cars`);
    if (w && far / w > 0.1) out.push(`the yearly counts moved by half or more for ${Math.round(far / w * 100)}% of the cars`);
  }
  return out;
}

function selftest() {
  const names = loadNames(), fail = m => { console.log("selftest FAILED " + m); process.exit(1); };
  const id = (nm, eretz, kinuy) => { const mk = names.maker(nm, eretz); return mk + "|" + lineOf(mk, names.base(kinuy)); };
  for (const [nm, eretz, kinuy, want] of [["טויוטה יפן", "יפן", "COROLLA HSD SDN", "טויוטה|COROLLA"], ["טויוטה טורקיה", "טורקיה", "COROLLA CROSS", "טויוטה|COROLLACROSS"], ["רנו טורקיה", "טורקיה", "CLIO", "רנו|CLIO"], ["ב מ וו גרמניה", "גרמניה", "X5 XDRIVE40I", "BMW|X5"],
    ["ב מ וו גרמניה", "גרמניה", "330E", "BMW|SERIES3"], ["מרצדס בנץ גרמנ", "גרמניה", "GLC 300 E 4MATIC", "מרצדס-בנץ|CLASSGLC"], ["סקודה צ'כיה", "צ'כיה", "OCTAVIA COMBI", "סקודה|OCTAV"], ["פיג'ו צרפת", "צרפת", "E-2008", "פיג'ו|2008"], ["ג'יפ ארהב\"", "ארהב\"", "GRAND CHEROKE L", "ג'יפ|GRANDCHEROKEE"], ["קרייזלר ארהב\"", "ארהב\"", "JEEP GRAND CHER", "קרייזלר|GRANDCHEROKEE"],
    ["קרייזלר ארהב\"", "ארהב\"", "GRAND VOYAGER", "קרייזלר|GRANDVOYAGER"], ["טויוטה יפן", "יפן", "LAND CRIUSER", "טויוטה|CRUISER"], ["טויוטה יפן", "יפן", "LAND CRUISER", "טויוטה|CRUISER"],
    ["MG סין", "סין", "MG350", "MG|MG350"], ["MG סין", "סין", "MG4 URBAN", "MG|MG4"], ["סיטרואן צרפת", "צרפת", "C4 GD PICASSO", "סיטרואן|C4PICASSO"], ["סיטרואן צרפת", "צרפת", "C4X", "סיטרואן|C4"], ["סיטרואן צרפת", "צרפת", "C4 CACTUS", "סיטרואן|C4CACTUS"], ["מזדה יפן", "יפן", "323 LANTIS", "מזדה|LANTIS323"], ["מזדה יפן", "יפן", "MAZDA 3", "מזדה|3"]]) {
    const got = id(nm, eretz, kinuy); if (got !== want) fail(`${nm} ${kinuy}: ${got}, not ${want}`);
  }
  const row = (name, code, year, on, off, tech = "הנעה רגילה", type = "P", maker = "קיה") => ({cd: 1, maker, base: names.base(name), name, code, type, year, tech, on, off});
  const b = buildTable([row("RIO", 1, 2026, 1000, 0), row("RIO", 1, 2026, 1000, 0), row("RIO", 2, 2025, 1900, 100), row("RIO HYBRID", 3, 2024, 3000, 0, "היברידי רגיל"), row("RIO", 4, 2012, 40, 160), row("RIO", 5, 2012, 900, 0, "הנעה רגילה", "M"), row("ONEOFF", 6, 2015, 3, 0),
    row("I35", 7, 2012, 500, 500, "הנעה רגילה", "P", "יונדאי"), row("ELANTRA", 8, 2026, 600, 0, "הנעה רגילה", "P", "יונדאי")], new Date("2026-12-31T00:00:00Z"));
  const T = b.table, at = n => T.l[T.k["1|" + n]], n = (a, y) => a[2 + y - a[1]];
  if (T.k["1|RIO"] !== T.k["1|RIO HYBRID"]) fail("a drive version is a line of its own");
  if (at("RIO")[0] !== 2000) fail("36 months: " + at("RIO")[0]);                                   // (1000 + 2000 + 3000) / 3, each code and year once
  if (n(at("RIO")[1], 2012) !== 200 || n(at("RIO")[1], 2025) !== 2000 || at("RIO")[1][0] !== 1000) fail("petrol counts " + at("RIO")[1]);   // sold, not still on the road; no commercial cars
  if (n(at("RIO")[2], 2024) !== 3000 || at("RIO").length !== 3) fail("hybrid counts " + JSON.stringify(at("RIO")));
  if (at("I35")[0] !== 200 || T.k["1|ONEOFF"] !== undefined) fail("a renamed model or a rare one");
  if (!checkTable(b, null).length) fail("a table of 4 names passed the gate");
  console.log("selftest ok");
}

if (process.argv[1] && process.argv[1].endsWith("value-table.mjs")) {
  const [dir] = process.argv.slice(2).filter(a => !a.startsWith("--"));
  if (process.argv.includes("--selftest")) selftest();
  else {
    if (!dir) throw new Error("usage: value-table.mjs <catalogue dir> [--merge]");
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "meta.json"), "utf8")), b = buildTable(readCatalogue(dir, loadNames()), new Date(meta.u + "T00:00:00Z"));
    let stats = null; try { stats = JSON.parse(fs.readFileSync("modelstats.json", "utf8")); } catch {}
    const problems = checkTable(b, stats && stats.val), text = JSON.stringify(b.table);
    console.log(`value table of ${b.table.u}: ${Object.keys(b.table.k).length} names in ${b.table.l.length} lines, ${(b.held / b.cars * 100).toFixed(1)}% of the private cars on the road, ${(Buffer.byteLength(text) / 1024).toFixed(0)} KB`);
    for (const p of problems) console.log(`::${process.env.SKIP_GATE === "1" ? "warning" : "error"}::value table check: ${p}`);
    if (problems.length && process.env.SKIP_GATE !== "1") { console.log("not written: the published table stays. If the change is real, re-run with skip_gate."); process.exit(1); }
    fs.mkdirSync("out", {recursive: true});
    fs.writeFileSync("out/val.json", text);
    if (process.argv.includes("--merge")) { if (!stats || !stats.m) throw new Error("modelstats.json is not there to merge into"); fs.writeFileSync("out/modelstats.json", JSON.stringify({...stats, val: b.table})); }
  }
}
