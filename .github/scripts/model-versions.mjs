// One model that the registry writes under many names. It puts an engine, a trim, a generation or a body into the name of the model (CRUZE 1.6 LS, CORSA-D,
// ASTRA ST, Q3 SPORTBACK), and until 1/2027 those cars were on no model page: the page of the Cruze said 4,736 cars, and there were more than 7,000.
//   SPELLED    whole names: a typing slip, the maker's other name for the car, or the same car filed under another maker (a Jeep under Chrysler)
//   VERSIONS   what may follow the name of the model and still be that model. Checked on 25.12.2026 against the registry's type codes, trims and bodies.
//              A long body is the same model (TIGUAN ALLSPACE, QASHQAI+2); a car of its own is not (C4 CACTUS), nor a plug-in or an electric version (NIRO EV).
//              Only where the registry itself files most plug-ins under the plain name (SUPERB, RAV4) do the few it calls PLUG IN or IV stay with them, by the app's folding
//              The I20N stays apart: it goes on after the I20 left the price list, and the page would say that an I20 starts at the price of an N
// Both are keyed by "maker's label|model", the names as the pages fold them (normModel, below). A name in neither keeps its own count, and the page of the model
// whose name it begins with says that it is not in the figure (follows, below). OLDER: an earlier car with the name of today's model.
// The car page counts by the same table: modelstats.json carries it under "same" (sameNames, below). modelstats.mjs writes it every month; after a change here:
//   node .github/scripts/model-versions.mjs --same       writes the key again into modelstats.json, from the names the file holds (--same --check only compares)
//   node .github/scripts/model-versions.mjs --selftest
// body-style and drive words split one model into several entries (COROLLA, COROLLA HSD SDN); merge them
export const NOISE = new Set(["HSD", "HEV", "HYBRID", "SDN", "SEDAN", "TS", "FL", "HB", "HATCHBACK", "SW"]);
export const normModel = m => { const t = m.replace(/^\.+/, "").replace(/^([A-Z]{3,})0$/i, "$1O").replace(/\s+-\s+/g, "-").toUpperCase().replace(/\s+/g, " ").split(" ").filter(x => !NOISE.has(x)); return (t.length ? t : [m]).join(" ").replace(/([A-Z]) (\d)/g, "$1$2").replace(/([A-Z])-(\d)/g, "$1$2"); };
export const SPELLED = {
  "קיה|PICANT0": "קיה|PICANTO", "טויוטה|LAND CRISER": "טויוטה|LAND CRUISER", "טויוטה|LAND CRIUSER": "טויוטה|LAND CRUISER", "סקודה|NEW OCTAVIA": "סקודה|OCTAVIA", "סקודה|OCTAVIYA": "סקודה|OCTAVIA",
  "סקודה|NEW SUPERB": "סקודה|SUPERB", "סקודה|NEW YETI": "סקודה|YETI", "שברולט|SPARK LS": "שברולט|SPARK", "סובארו|IMPREZA NEW": "סובארו|IMPREZA",
  "סובארו|F0RESTER": "סובארו|FORESTER", "BYD|BYD SEAL U": "BYD|SEAL U", "סוזוקי|CROSSOVER": "סוזוקי|SX4 CROSSOVER", "סוזוקי|LX-GRAND VITARA": "סוזוקי|GRAND VITARA", "יונדאי|TOCSON": "יונדאי|TUCSON",
  "טויוטה|D/F HILUX VIGO": "טויוטה|HILUX", "טויוטה|PROACE CITY": "טויוטה|TOYOTA CITY",
  "MG|EHS": "MG|EHS PHEV",   // since 2025 the plug-in EHS is filed without the word
  "סיטרואן|C4 GD PICASSO": "סיטרואן|C4 PICASSO",   // the long body, which the register mostly files as a C4 PICASSO
  // the ones below were found by the type code and by reading every name that no page counts, 646 of them: none begins with the name of its model. The app's own
  // table for the recalls (CAR_ALIASES in index.html) knows most of them too
  "קיה|RI0": "קיה|RIO", "אופל|TRA BERLINA": "אופל|ASTRA", "אופל|BERLINA": "אופל|ASTRA", "סקודה|SPACEBACK": "סקודה|RAPID", "סקודה|S.BACK SCOUT": "סקודה|RAPID", "סוזוקי|איגניס": "סוזוקי|IGNIS",
  "סיטרואן|GRAND BERLING0": "סיטרואן|BERLINGO", "אאודי|SPORTBACK A3": "אאודי|A3 SPORTBACK", "פולקסווגן|CARAVEL": "פולקסווגן|CARAVELLE",
  "טויוטה|CRUISER": "טויוטה|LAND CRUISER", "טויוטה|PRADO": "טויוטה|LAND CRUISER", "טויוטה|פראדו": "טויוטה|LAND CRUISER",   // the Prado is filed as a Land Cruiser since 2003
  "קרייזלר|GRAND CHEROKEE": "ג'יפ|GRAND CHEROKEE", "קרייזלר|GRAND CHRROKEE": "ג'יפ|GRAND CHEROKEE", "קרייזלר|GRAND CHEROKE L": "ג'יפ|GRAND CHEROKEE", "קרייזלר|JEEP GRAND CHER": "ג'יפ|GRAND CHEROKEE",
  "קופרה|CUPRA": "סיאט|CUPRA",
  "שברולט|TRAIBLAZER": "שברולט|TRAILBLAZER", "שברולט|TRALBLAZER EXT": "שברולט|TRAILBLAZER",   // the American off-roader of 2005 to 2009, see OLDER
  "טויוטה|4-VAR3דלתות": "טויוטה|RAV4", "טויוטה|טויוטה 4 VAR": "טויוטה|RAV4", "טויוטה|קורולה טרה אוטו'": "טויוטה|COROLLA", "טויוטה|טויוטה קורולה ILG +": "טויוטה|COROLLA",
  "טויוטה|היילקס C\\D2X4": "טויוטה|HILUX", "טויוטה|היילקס C\\D2X4 מהודר": "טויוטה|HILUX",
  "BMW|116": "BMW|116I", "BMW|120": "BMW|120I",   // since 2025 the registry leaves out the I
  "אאודי|SQ5 SPORTBACK": "אאודי|SQ5", "סיאט|FORMENTOR": "קופרה|FORMENTOR",
  // names of 10 to 49 cars, by the same two ways
  "אאודי|SPORTBACK": "אאודי|A3 SPORTBACK", "אופל|ASTRA H": "אופל|ASTRA", "ג'יפ|G CHEROKEE L": "ג'יפ|GRAND CHEROKEE", "ג'יפ|GRAND CHEROKE L": "ג'יפ|GRAND CHEROKEE", "קרייזלר|GRADN CHEROKEE": "ג'יפ|GRAND CHEROKEE", "קרייזלר|גרנד צרוקי 5 דלת'": "ג'יפ|GRAND CHEROKEE",
  "טויוטה|לנד קרוזר_קצר": "טויוטה|LAND CRUISER", "סובארו|EMPREZA B3": "סובארו|IMPREZA B3", "סובארו|FORESTER TORB0": "סובארו|FORESTER", "סובארו|אימפרזה 0061 TA": "סובארו|IMPREZA", "סוזוקי|SUPER BALENO": "סוזוקי|BALENO",
  // names whose cars are nearly all off the road: found on 25.12.2026 by reading every name of 30 scrapped cars or more, model year 2000 on, that no page counts. The Clio
  // read 73% more scrapped cars than the average, and without the CLIO B of 2000 to 2002 that was the figure of the later ones only
  "רנו|1 KANGOO": "רנו|KANGOO", "רנו|1TRAFIC": "רנו|TRAFIC", "קיה|DEED": "קיה|CEED", "MG|MG 3": "MG|MG3",
  "סיטרואן|JUMP": "סיטרואן|JUMPY", "סיטרואן|JUMP HDI": "סיטרואן|JUMPY",   // not a Jumper: 374 of the 647 carry the Jumpy's own type number (BERHZB), the rest its next one (BYRHXB)
  "סיאט|IBIZAA": "סיאט|IBIZA", "קיה|TORENTO": "קיה|SORENTO", "שברולט|CURZE": "שברולט|CRUZE",
};
const VERSIONS = {
  "אאודי|A3": /^(DESIGN|CABRIOLET)$/, "אאודי|A3 SPORTBACK": /^40$/, "אאודי|A4": /^TURBO$/, "אאודי|Q2": /^DESIGN$/, "אאודי|Q3": /^(SPORTBACK|SB)?([34][05])?(TFSI)?$/, "אאודי|Q5": /^(DESIGN|(SPORTBACK)?(40)?(TFSI)?)$/,
  "אופל|ASTRA": /^(ST|BERLINA|GTC|G?TDI)$/, "אופל|CORSA": /^([BCD]|WR)$/, "אופל|MOKKA": /^X$/,
  "BYD|ATTO3": /^EVO$/, "MG|MG4": /^ELECTRIC$/, "דאצ'יה|SANDERO": /^STEPWAY$/,
  "הונדה|CIVIC": /^(TOURER|(5D)?(10|15|20))$/, "הונדה|CR-V": /^(15|20)$/, "הונדה|JAZZ": /^(15|CROSS?TAR)$/,
  "טויוטה|HILUX": /^VIGOS?$/, "טויוטה|TOYOTA CITY": /^VAN$/, "טויוטה|YARIS": /^(STYLE|SPORT)$/,
  "מזדה|MAZDA3": /^SPORT$/, "מיצובישי|LANCER": /^SPORTBACK?$/, "ניסאן|QASHQAI": /^(PLUS)?2$/,
  "סובארו|FORESTER": /^TURBO$/, "סובארו|IMPREZA": /^(TURBO|TURNEW)$/, "סיאט|ATECA": /^(STYLE|FR|XPERIENCE)$/, "סיאט|IBIZA": /^(FLOW|ST)$/, "סיאט|LEON": /^CUPRA$/, "סיטרואן|JUMPY": /^HDI$/,
  "סקודה|FABIA": /^(HATCH|SPACE)$/, "סקודה|OCTAVIA": /^(S|RS|SPACE)$/,
  "פולקסווגן|GOLF": /^(GTI|TDI|V5)$/, "פולקסווגן|PASSAT": /^(VARIANT|V5)$/, "פולקסווגן|POLO": /^((FL)?GTI|CLASSIC|VARIANT)$/, "פולקסווגן|T-CROSS": /^LIFE$/, "פולקסווגן|TIGUAN": /^(ALLSPACE?|AS(15E)?|15L?)$/,
  "רנו|CLIO": /^(B|3)$/, "רנו|KANGOO": /^2$/, "שברולט|CRUZE": /^[1I][468]L[ST]$/,
  "קופרה|FORMENTOR": /^(4X4|VZ)$/, "קופרה|CUPRA LEON": /^VZ$/,
};
const letters = s => String(s).toUpperCase().replace(/[^A-Z0-9]/g, "");
const byLabel = {}; for (const [k, re] of Object.entries(VERSIONS)) { const [l, m] = k.split("|"); (byLabel[l] ||= []).push([m, letters(m), re]); }
/* the maker and the model whose page counts this name, or null when the name stands for itself */
export function homeOf(label, name) {
  const s = SPELLED[label + "|" + name]; if (s) return s.split("|");
  const n = letters(name);
  for (const [model, m, re] of byLabel[label] || []) if (n.length > m.length && n.startsWith(m) && re.test(n.slice(m.length))) return [label, model];
  return null;
}
/* names a reader may take for the page's model though they do not begin with it. A maker other than the page's stands before the name */
const ALSO = {
  // one car that the registry files under two names, mostly from the year it was renamed
  "רנו|MEGANE": ["GRAND COUPE"], "רנו|GRAND COUPE": ["MEGANE"], "איסוזו|D-MAX": ["PICK-UP"], "איסוזו|PICK-UP": ["D-MAX"], "סוזוקי|S-CROSS": ["SX4 CROSSOVER"], "סוזוקי|SX4 CROSSOVER": ["S-CROSS"],
  "סיטרואן|C4 PICASSO": ["C4 SPACETOURER"], "סיטרואן|C4 SPACETOURER": ["C4 PICASSO"], "סובארו|XV": ["CROSSTREK"], "סובארו|CROSSTREK": ["XV"], "אאודי|A3 SPORTBACK": ["A3"],
  // a page whose own name is one version of the model, or the name of the make
  "שברולט|MALIBU LT": ["MALIBU"], "פיאט|FIAT500 1.2": ["FIAT500", "FIAT500 1.4"], "BMW|118I": ["116I", "120I"], "BMW|X1 SDRIVE18I": ["X1 SDRIVE20I", "X1 XDRIVE25E"],
  "לקסוס|LEXUS NX350H": ["LEXUS NX300H", "LEXUS NX450PHEV", "LEXUS NX200T", "LEXUS NX300"], "BYD|BYD ATTO2 DM-I": ["BYD ATTO2"], "צ'רי|TIGGO7 PRO": ["TIGGO7"], "סיאט|CUPRA": ["קופרה|FORMENTOR", "קופרה|CUPRA LEON"],
  // a car of its own whose name holds the page's name
  "קיה|CEED": ["XCEED"], "סיאט|LEON": ["קופרה|CUPRA LEON"], "סיטרואן|C4": ["E-C4 X"], "אאודי|Q5": ["SQ5"],
};
/* an earlier car that had the name of today's model: its years and its scrapped cars say nothing of the car on sale, so the page leaves it out and says so.
   Keyed by the registry's maker and the model, as pages.mjs groups them */
export const OLDER = {"שברולט|TRAIL BLAZER": "שברולט|TRAILBLAZER", "מרוטי סוזוקי|BALENO": "סוזוקי|BALENO"};
/* does another model's name begin with this one's (C4 CACTUS and C4), so that a reader may think its cars are in the figure? Not C30 and C3, nor MG350 and MG3 */
export function follows(label, name, model, of = label) {   // of: the maker of the other name
  if ((ALSO[label + "|" + model] || []).includes(of === label ? name : of + "|" + name)) return true;
  if (of !== label) return false;
  const l = letters(label), forms = x => { const f = letters(x); return l && f.startsWith(l) && f.length > l.length + 1 ? [f, f.slice(l.length)] : [f]; };
  return forms(name).some(n => forms(model).some(m => m.length > 1 && n.length > m.length && n.startsWith(m) && !(/\d$/.test(m) && /^\d/.test(n.slice(m.length)))));
}
/* the names the monthly count keeps (modelstats.mjs): 500 cars of its own, or 50 of a model that has 500: by the app's folding of names, as a name that
   begins with a common one, or as a name some page says it leaves out. A whole name of SPELLED is kept from 10 cars.
   The 50 (and the 10) are counted with the cars off the road: of the Berlingos made in France 36 are on the road and 5,834 are not, and by the 36 alone they were left out.
   rows: [{id, maker, name, total, all}], total: on the road, all: and off it; base: the app's folding */
const flat = s => String(s).split("|").pop().toUpperCase().replace(/\s/g, ""), WHOLE = new Set(Object.keys(SPELLED).map(flat)), SAID = new Set([...Object.values(ALSO).flat(), ...Object.values(OLDER)].map(flat));
export function keptNames(rows, base) {
  const first = s => String(s).split(/[\s-]/)[0], fam = new Map(), famOf = r => first(r.maker) + "|" + base(r.name);
  for (const r of rows) fam.set(famOf(r), (fam.get(famOf(r)) || 0) + r.total);
  const common = new Map(); for (const r of rows) if (fam.get(famOf(r)) >= 500) { const k = first(r.maker); (common.get(k) || common.set(k, new Set()).get(k)).add(letters(r.name)); }
  const begins = r => [...common.get(first(r.maker)) || []].some(c => c.length > 1 && letters(r.name).startsWith(c));
  return new Set(rows.filter(r => { const all = r.all || r.total; return r.total >= 500 || all >= 50 && (fam.get(famOf(r)) >= 500 || SAID.has(flat(r.name)) || begins(r)) || all >= 10 && WHOLE.has(flat(r.name)); }).map(r => r.id));
}

/* the table as the car page needs it («הדגם הזה מול הממוצע», msSame in index.html): the app's folded name of a car -> the model whose page counts it. A register moves a car from
   FABIA SPACE to FABIA and keeps the old name for one that was scrapped, so that name alone said 70% of the year was off the road, and all Fabias of 2012 are at 24%.
   The page asks by the name alone, without the maker, so a name goes in only when all the names of the file that fold to it, of every maker, are sent to one model.
   A name sent to another maker (a Jeep filed under Chrysler) goes in too: the page keeps the car's own maker, and counts that maker's cars of the model.
   rows: [{label, name}], the names of modelstats.json with their maker's label; base: the app's folding */
export function sameNames(rows, base) {
  const to = new Map();
  for (const {label, name} of rows) { const b = base(name), h = homeOf(label, normModel(name)); (to.get(b) || to.set(b, new Set()).get(b)).add(h ? h[1] : ""); }
  return Object.fromEntries([...to].filter(([b, t]) => t.size === 1 && !t.has("") && base([...t][0]) !== b).map(([b, t]) => [b, [...t][0]]).sort((x, y) => x[0] < y[0] ? -1 : 1));
}
/* the same for a whole modelstats.json; labelOf: the maker's label by the name the register writes */
export const sameOf = (m, base, labelOf) => sameNames(Object.entries(m).map(([k, v]) => ({label: labelOf(v.name), name: k.slice(k.indexOf("|") + 1)})), base);

/* the registers of struck-off vehicles hold every kind of vehicle, and the register that the pages count on the road holds private and commercial cars up to 3,500 kg.
   A struck-off vehicle stands beside them only when it could have stood in that register: kinds (sug_rechev_cd) 100 to 399 without the taxis (120 to 124 and 150), and
   640, a private minibus. The taxis and the public buses have a register of their own, and a taxi's number does not end when the car does: one that is sold for private
   use gets a new number, and the old one is struck off. On 27.12.2026 28,293 of the 73,095 struck-off taxis stood in the registers of private cars under another number
   (three of every four that are ten years old or less), and 2,925 of 1,385,516 private cars. Until then half of the "scrapped" Octavias were taxis, and most of them
   drove, and the brands' totals held trucks, buses and motorcycles too: Volvo 38,054 struck-off "cars" of which 18,990 were cars.
   kind, kg: as the register writes them, numbers or text. A commercial car with no weight is counted, and so is a row that says no kind (none of the 2,418,180 did on that
   day, and six of every seven are cars; when more than 1% stop saying it, modelstats.mjs stops) */
export const isCar = (kind, kg) => { const k = Number(String(kind ?? "").trim()) || 0, small = !(Number(String(kg ?? "").trim()) > 3500); return k >= 100 && k < 200 && !(k >= 120 && k < 130) && k !== 150 || (k >= 200 && k < 400 || k === 640 || k === 0) && small; };

// the model and the makers' pages count from this model year on. The registers of cancelled cars hold no model name for 60% of the cars of 1996 and 15% of those of 1998, and
// write many of the others by hand in Hebrew, so for those years no page can say how many cars of a model are off the road. Of the cars on the road today 0.2% are older
export const FIRST = 2000;
/* How often the cars of a model (or of a maker) left the road, against the average of the same model years: the figure of the model pages, the makers' pages, check/off-road and
   the quarterly article. years: {2019: {act, off}}, cars on the road and off it; nat: the same of all cars. rate: 1 is the average, null when under 30 cars were expected off it.
   All years together can speak for cars that are hardly met any more. An old year weighs the most, because most of its cars are off the road already: the Peugeot 5008 read
   2.3 times the average, and from model year 2019 on, 81% of the 5008s on the road, it stands a tenth below it (found by the strategy thread, 27.12.2026). So the same is
   reckoned over the newest years that together hold 80% of its cars on the road (late: from, share, rate; null when under 20 were expected off the road in them), and a page
   says both when they are a quarter apart or more */
export function offRate(years, nat) {
  const exp = y => { const n = nat[y], t = years[y]; return n && n.act + n.off ? (t.act + t.off) * n.off / (n.act + n.off) : 0; }, ys = Object.keys(years).sort((a, b) => b - a);
  const act = ys.reduce((s, y) => s + years[y].act, 0), off = ys.reduce((s, y) => s + years[y].off, 0), all = ys.reduce((s, y) => s + exp(y), 0), rate = all >= 30 ? off / all : null;
  let a = 0, o = 0, e = 0, from = 0; for (const y of ys) { if (a >= .8 * act) break; a += years[y].act; o += years[y].off; e += exp(y); from = Number(y); }
  const late = rate !== null && e >= 20 ? {from, share: a / act, rate: o / e} : null;
  return {act, off, rate, late, apart: !!late && Math.abs(late.rate - rate) >= .25};
}
/* the figures of a maker's page (br in modelstats.json), of every car of the maker, also those whose model is rare or is not named in the registers. years: {2019: {act, off, rec}},
   cars on the road, off it, and on it with an open recall; nat: the same years of all makers. off and same (on the road) are of model year FIRST on, one base for a share */
export function brandFigures(years, nat) {
  const sum = k => Object.values(years).reduce((s, t) => s + (t[k] || 0), 0), dec = x => +x.toFixed(4);
  const r = offRate(Object.fromEntries(Object.entries(years).filter(([y]) => Number(y) >= FIRST)), nat), top = Object.entries(years).sort((a, b) => b[1].act - a[1].act)[0];
  return {act: sum("act"), rec: sum("rec"), off: r.off, same: r.act, peak: top ? [Number(top[0]), top[1].act] : null, rate: r.rate === null ? null : dec(r.rate), late: r.late && {from: r.late.from, share: dec(r.late.share), rate: dec(r.late.rate)}, apart: r.apart};
}
/* the ten models of check/off-road and of the quarterly article: 3,000 cars or more on the road, the highest figure first. A model stands there only when its newer years
   too are a tenth or more above the average: whoever reads such a list is about to buy a car of those years. Two that read the same (2.5 and 2.5) stand by their newer
   years, so a model whose figure comes from its former generation does not lead the list and give the article its headline. rows: {act, offRel, late} */
export const offTop = rows => rows.filter(r => r.act >= 3000 && r.offRel > 1 && r.late && r.late.rate >= 1.1).sort((a, b) => b.offRel.toFixed(1) - a.offRel.toFixed(1) || b.late.rate - a.late.rate).slice(0, 10);

function selftest() {
  const fail = m => { console.log("selftest FAILED " + m); process.exit(1); };
  for (const [label, name, want] of [["שברולט", "CRUZE1.6 LS", "שברולט|CRUZE"], ["שברולט", "CRUZE I.6 LS", "שברולט|CRUZE"], ["שברולט", "CRUZE", null], ["אופל", "MOKKA-X", "אופל|MOKKA"], ["אופל", "CORSA-D", "אופל|CORSA"],
    ["אאודי", "Q3 SB40", "אאודי|Q3"], ["אאודי", "Q3 SBACK ETRON", null], ["אאודי", "A3 SPORTBACK", null], ["אאודי", "A3 SPORTBACK40", "אאודי|A3 SPORTBACK"], ["סיטרואן", "C4 CACTUS", null], ["סיטרואן", "C4X", null], ["סיטרואן", "C4 GD PICASSO", "סיטרואן|C4 PICASSO"],
    ["קיה", "NIRO EV", null], ["קיה", "NIRO PLUS", null], ["פולקסווגן", "TIGUAN ALLSPACE", "פולקסווגן|TIGUAN"], ["פולקסווגן", "GOLF PLUS", null], ["מזדה", "MAZDA3 SPORT", "מזדה|MAZDA3"], ["ניסאן", "QASHQAI2", "ניסאן|QASHQAI"],
    ["קרייזלר", "GRAND CHEROKEE", "ג'יפ|GRAND CHEROKEE"], ["ג'יפ", "GRAND CHEROKEE", null], ["יונדאי", "TOCSON", "יונדאי|TUCSON"], ["סקודה", "OCTAVIA S", "סקודה|OCTAVIA"], ["סקודה", "OCTAVIA", null], ["הונדה", "CIVIC5D1.5", "הונדה|CIVIC"],
    ["רנו", "CLIO B", "רנו|CLIO"], ["רנו", "1 KANGOO", "רנו|KANGOO"], ["סיטרואן", "JUMP", "סיטרואן|JUMPY"], ["סיטרואן", "JUMPER", null], ["קיה", "DEED", "קיה|CEED"], ["אופל", "CORSA-C", "אופל|CORSA"], ["אופל", "ASTRA-G TDI", "אופל|ASTRA"], ["פולקסווגן", "PASSAT VARIANT", "פולקסווגן|PASSAT"], ["פולקסווגן", "PASSAT CC", null],
    ["קיה", "RI0", "קיה|RIO"], ["אופל", "TRA BERLINA", "אופל|ASTRA"], ["טויוטה", "PRADO", "טויוטה|LAND CRUISER"], ["סקודה", "SPACEBACK", "סקודה|RAPID"], ["פולקסווגן", "POLO FLGTI", "פולקסווגן|POLO"], ["רנו", "GRAND COUPE", null],
    ["שברולט", "TRAIBLAZER", "שברולט|TRAILBLAZER"], ["שברולט", "TRAIL BLAZER", null], ["שברולט", "TRAILBLAZER", null], ["טויוטה", "היילקס C\\D2X4", "טויוטה|HILUX"], ["קופרה", "FORMENTOR4X4", "קופרה|FORMENTOR"], ["קופרה", "CUPRA LEON", null], ["קופרה", "CUPRA", "סיאט|CUPRA"]]) {
    const got = homeOf(label, name); if ((got && got.join("|")) !== want) fail(`${label} ${name}: ${got}, not ${want}`);
  }
  for (const k of [...Object.values(SPELLED), ...Object.keys(VERSIONS)]) { const [l, m] = k.split("|"), h = homeOf(l, m); if (h) fail(`${k} is a page's name, and it is sent on to ${h.join("|")}`); }
  for (const [label, name, model, want, of] of [["סיטרואן", "C4 CACTUS", "C4", true], ["סיטרואן", "C4", "C4", false], ["סיטרואן", "C30", "C3", false], ["MG", "MG350", "MG3", false], ["MG", "MG4 URBAN", "MG4", true], ["BYD", "DOLPHIN SURF", "BYD DOLPHIN", true],
    ["יונדאי", "IONIQ6", "IONIQ", true], ["קיה", "NIRO", "NIRO EV", false], ["פיג'ו", "2008", "208", false],
    ["רנו", "GRAND COUPE", "MEGANE", true], ["רנו", "MEGANE", "GRAND COUPE", true], ["שברולט", "MALIBU", "MALIBU LT", true], ["טויוטה", "COROLLA", "COROLLA CROSS", false], ["איסוזו", "PICK-UP", "D-MAX", true],
    ["סיאט", "FORMENTOR", "CUPRA", true, "קופרה"], ["סיאט", "FORMENTOR", "CUPRA", false], ["סיאט", "CUPRA PLUS", "CUPRA", false, "קופרה"]]) if (follows(label, name, model, of) !== want) fail(`${name} after ${model}: ${!want}`);
  for (const [a, b] of Object.entries(OLDER)) { const [mk, m] = b.split("|"); if (a === b || homeOf(mk, m)) fail(`${b} is another car than ${a}, and it is counted`); }
  const base = s => letters(s).replace(/HEV$/, ""), row = (id, maker, name, total, all) => ({id, maker, name, total, all});
  const kept = keptNames([row(1, "שברולט ארהב", "CRUZE", 4700), row(2, "שברולט קוריאה", "CRUZE I.6 LS", 370), row(3, "יונדאי קוריאה", "TOCSON", 380), row(4, "יונדאי קוריאה", "TUCSON", 70000), row(5, "יונדאי קוריאה", "TUCSON HEV", 60),
    row(6, "סיטרואן צרפת", "CRUZE LT", 90), row(7, "שברולט קוריאה", "CRUZE 1.4", 20), row(8, "שברולט קוריאה", "ALERO", 300),
    row(9, "סוזוקי יפן", "BALENO", 370), row(10, "טויוטה יפן", "היילקס C\\D 2X4", 33), row(11, "ב מ וו גרמניה", "X1 XDRIVE25E", 40), row(12, "שברולט קוריאה", "CRUZE 18 LT", 16, 114), row(13, "שברולט קוריאה", "EVANDA", 5, 712)], base);
  // 6: another maker's; 7 and 11: under 50 cars; 8 and 13: a rare model of its own; 9: a page says that it leaves it out; 10: a name of the table; 12: 16 cars on the road and 98 off it
  if ([...kept].sort((a, b) => a - b).join() !== "1,2,3,4,5,9,10,12") fail("kept names " + [...kept].join());
  // the car page's table: a version and a slip go to their model; the model's own name, a car of its own and a name the app folds by itself do not; a name that two makers
  // use goes in only when both send it to one model (GRAND CHEROKE L, not SPACE)
  const L = (label, ...names) => names.map(name => ({label, name})), same = sameNames([...L("סקודה", "FABIA", "FABIA SPACE", "ROOMSTER", "SPACEBACK"), ...L("סיטרואן", "C4", "C4 CACTUS"), ...L("יונדאי", "TUCSON HEV", "TOCSON"),
    ...L("ג'יפ", "GRAND CHEROKEE", "GRAND CHEROKE L"), ...L("קרייזלר", "GRAND CHEROKE L", "JEEP GRAND CHER"), ...L("אופל", "ASTRA", "BERLINA"), ...L("פיאט", "BERLINA")], base);
  if (JSON.stringify(same) !== '{"FABIASPACE":"FABIA","GRANDCHEROKEL":"GRAND CHEROKEE","JEEPGRANDCHER":"GRAND CHEROKEE","SPACEBACK":"RAPID","TOCSON":"TUCSON"}') fail("the car page's table: " + JSON.stringify(same));
  // kinds of vehicles: private, commercial, a private minibus and a row with no kind are cars; a taxi, a public bus, a truck over 3,500 kg, a motorcycle, a trailer and a tractor are not
  for (const [kind, kg, want] of [[112, 1500, true], ["0112", "", true], [341, 2800, true], [212, "3500", true], [214, 7500, false], [204, null, true], [640, 3500, true], [640, 5000, false], [174, 5000, true], [121, 1700, false], ["124", 0, false], [150, 3000, false],
    [622, 5000, false], [611, 18000, false], [10, 200, false], ["", 1500, true], [null, null, true], [null, 9000, false], [430, 750, false], [810, 3000, false]]) if (isCar(kind, kg) !== want) fail(`kind ${kind} of ${kg} kg is ${want ? "" : "not "}a car`);
  // the average: 50 of every 100 cars of 2010 are off the road, and 5 of every 100 of 2020. A: a bad old generation and a common new one; B: common in all years; C: too few cars
  { const nat = {2010: {act: 500, off: 500}, 2020: {act: 950, off: 50}}, r = (a, b) => offRate({2010: a, 2020: b}, nat), A = r({act: 100, off: 300}, {act: 950, off: 50}), B = r({act: 100, off: 100}, {act: 475, off: 25}), C = r({act: 10, off: 30}, {act: 95, off: 5});
    if (A.rate !== 1.4 || A.late.rate !== 1 || A.late.from !== 2020 || A.late.share.toFixed(2) !== "0.90" || !A.apart) fail("the figure of the newer years: " + JSON.stringify(A));
    if (B.rate !== 1 || B.apart) fail("a model like the average: " + JSON.stringify(B)); if (C.rate !== null || C.late || C.apart) fail("too few cars: " + JSON.stringify(C)); if (offRate({}, nat).rate !== null) fail("no cars");
    const b = brandFigures({1998: {act: 7, off: 900}, 2010: {act: 100, off: 300, rec: 10}, 2020: {act: 950, off: 50, rec: 32}}, {1998: {act: 1, off: 99}, ...nat});
    if (JSON.stringify(b) !== '{"act":1057,"rec":42,"off":350,"same":1050,"peak":[2020,950],"rate":1.4,"late":{"from":2020,"share":0.9048,"rate":1},"apart":true}') fail("the figures of a maker's page: " + JSON.stringify(b));
    const list = offTop([{n: 1, act: 5000, offRel: 1.5, late: {rate: 1.2}}, {n: 2, act: 5000, offRel: 2.3, late: {rate: .9}}, {n: 3, act: 5000, offRel: 1.6, late: {rate: 1.6}}, {n: 4, act: 2000, offRel: 3, late: {rate: 3}}, {n: 5, act: 5000, offRel: 2, late: null}, {n: 6, act: 5000, offRel: null, late: null}, {n: 7, act: 5000, offRel: 1.62, late: {rate: 1.3}}]);
    if (list.map(r => r.n).join() !== "3,7,1") fail("the ten models: " + list.map(r => r.n).join()); }
  console.log("selftest ok");
}
const has = x => process.argv.includes(x);
if (process.argv[1] && process.argv[1].endsWith("model-versions.mjs")) {
  if (has("--selftest")) selftest();
  if (has("--same")) {
    const fs = await import("node:fs"), {loadNames} = await import("./value-table.mjs"), {brandLabel, makeOf} = await import("./brands.mjs");
    const {val, same: was, ...ms} = JSON.parse(fs.readFileSync("modelstats.json", "utf8")), same = sameOf(ms.m, loadNames().base, n => brandLabel(makeOf(n))), equal = JSON.stringify(was) === JSON.stringify(same);
    console.log(`${Object.keys(same).length} names, ${equal ? "as in the file" : was ? "not as in the file" : "the file has none"}`);
    if (!equal && has("--check")) { console.log("::error file=modelstats.json::the car page's names are not the table's: node .github/scripts/model-versions.mjs --same writes them again" + (was ? "" : ". A file with no names was built by an older code: count again")); process.exit(1); }
    if (!equal) fs.writeFileSync("modelstats.json", JSON.stringify({...ms, same, ...(val ? {val} : {})}));
  }
}
