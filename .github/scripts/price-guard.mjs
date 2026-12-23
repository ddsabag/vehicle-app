// Which prices of the ministry's price list no buyer was ever asked for, and which model names are not names. Used by models.mjs, whose list feeds
// the search by budget (filterGroups in index.html) and the list-price line of the model pages (pages.mjs): there one wrong row sets the price of a
// whole model, because both show the lowest price.
//   node .github/scripts/price-guard.mjs --selftest
// Why (23.12.2026, reported by the design thread): the search "SUV עד 100 אלף" held five results, all of them wrong rows of small parallel importers:
// a Land Cruiser at 40,000, a Suburban at 55,000, a Toyota called "11111" at 50,000. The register holds what the importer typed: a price in another
// currency, a digit too few or too many, a price before tax.
// The thresholds were read off all 103,877 priced rows (22.12.2026), not guessed:
//   same  the price against the same model with a similar engine power, a year or two either way, from at least two other importers (one voice each, so
//         an importer with 17 rows of one wrong price does not outvote the others). Skipped under 0.5: no official importer's price with a car on the
//         road stands under 0.54 (Outlander 2021), and what stands under 0.5 is a single import at a third of everybody's price.
//   like  the price against cars of the same type and fuel, power and weight within 15%, a year either way. It only decides when nobody else imports
//         the model. Skipped under 0.25: the cheapest true ones start at 0.29 (new Chinese plug-in cars: iCar V27, Wey Coffee 01, Zeekr 7GT).
//   high  over 3 times both: a digit too many (Wrangler 3,540,000), and the armoured Superb at 1,482,239, a true price that is nobody's list price.
// 104 of the 103,877 rows are skipped, on 119 cars.

export const LIMIT = {same: 0.5, like: 0.25, high: 3};
// Latin maker names that stand in the register as a whole model name on a handful of rows ("טויוטה TOYOTA"). Not here, because they are true names there:
// CUPRA (6,500 cars), SERES, INFINITI, LEXUS (sold by Toyota's importer), SMART, MINI, GENESIS, HUMMER, LINCOLN.
const MAKERS = ["TOYOTA", "HYUNDAI", "KIA", "MAZDA", "SKODA", "SEAT", "VOLKSWAGEN", "SUZUKI", "MITSUBISHI", "HONDA", "NISSAN", "SUBARU", "RENAULT", "DACIA", "PEUGEOT", "CITROEN", "OPEL", "FIAT", "FORD",
  "CHEVROLET", "JEEP", "CHRYSLER", "DODGE", "CADILLAC", "BUICK", "GMC", "BMW", "MERCEDES", "MERCEDES-BENZ", "AUDI", "PORSCHE", "VOLVO", "JAGUAR", "LAND ROVER", "TESLA", "BYD", "MG", "CHERY", "GEELY", "ISUZU"];
const flat = s => String(s || "").toUpperCase().replace(/[^A-Z0-9א-ת]/g, "");
const MAKER_FLAT = new Set(MAKERS.map(flat));
/* a name that says nothing: one sign repeated three times or more ("11111", "JJJJJJ"; TT and CC are cars), "TEST" (BYD, 12/2026), or the maker's own
   name again */
export const notAName = name => /^(.)\1{2,}$|^TEST$/.test(flat(name)) || MAKER_FLAT.has(flat(name));

// one family per model across importers: TOYOTA COROLLA = COROLLA, SUPERB FL = SUPERB, SANTA FE = SANTAFE
const MAKER_FIRST = new RegExp(`^(${[...MAKERS].sort((a, b) => b.length - a.length).join("|")})\\s+(?=\\S)`);
const GEN = /^(FL|FACELIFT|NEW|II|III|IV)$/;
export const family = (brand, name) => {
  const t = String(name || "").trim().toUpperCase().replace(/\s+/g, " ").replace(MAKER_FIRST, "").split(" "), k = t.filter(x => !GEN.test(x));
  return String(brand || "").trim().split(/\s+/)[0] + "|" + flat((k.length ? k : t).join(""));
};
// "יוניון מוטורס בע"מ" and "יוניון מוטורס" are one importer
const importer = s => flat(s).replace(/בעמ$/, "");
const median = a => { const s = Float64Array.from(a).sort(), n = s.length; return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2; };
const add = (m, k, v) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
const near = (a, b, d) => Math.abs(a - b) <= d * b;

/* rows: [{brand, name, imp, type, fuel, y, hp, kg, price}] (price in shekels; hp, kg: 0 when the register has none)
   Returns {skip: Map(row -> {why: "low" | "high", same, like}), judged: how many rows had anything to be compared with} */
export function oddPrices(rows) {
  const spec = new Map(), fam = new Map(), memo = new Map(), skip = new Map(); let judged = 0;
  const R = rows.filter(r => r.price > 0 && r.y).map(r => ({r, f: family(r.brand, r.name), i: importer(r.imp), s: r.hp > 0 && r.kg > 0 && r.fuel ? `${String(r.type || "").trim().toUpperCase()}|${r.fuel}|` : ""}));
  for (const x of R) { add(fam, x.f, x); if (x.s) add(spec, x.s + x.r.y, x.r); }
  for (const a of spec.values()) a.sort((p, q) => p.hp - q.hp);
  const from = (a, v) => { let i = 0, j = a.length; while (i < j) { const k = (i + j) >> 1; if (a[k].hp < v) i = k + 1; else j = k; } return i; };
  // cars like this one: at least five besides the row itself
  const like = x => {
    if (!x.s) return 0;
    const {y, hp, kg} = x.r, key = `${x.s}${y}|${hp}|${kg}`; let v = memo.get(key);
    if (v === undefined) {
      const out = [];
      for (const yy of [y - 1, y, y + 1]) { const a = spec.get(x.s + yy) || []; for (let i = from(a, hp * 0.85); i < a.length && a[i].hp <= hp * 1.15; i++) if (near(a[i].kg, kg, 0.15)) out.push(a[i].price); }
      memo.set(key, v = out.length > 5 ? median(out) : 0);
    }
    return v;
  };
  // the same model from other importers: each one's own median, from two importers up; the middle one, and of two in the middle the one that speaks
  // for the price (the lower for a low price, the higher for a high one), so that one wrong voice of two condemns nobody
  const same = (x, high, anyPower) => {
    const by = new Map();
    for (const o of fam.get(x.f)) if (o.i !== x.i && Math.abs(o.r.y - x.r.y) <= 2 && (anyPower || (x.r.hp > 0 && o.r.hp > 0 && near(o.r.hp, x.r.hp, 0.2)))) add(by, o.i, o.r.price);
    const v = [...by.values()].map(median).sort((a, b) => a - b), n = v.length;
    return n >= 2 ? v[high ? n >> 1 : (n - 1) >> 1] : 0;
  };
  for (const x of R) {
    const p = x.r.price, l = like(x), s = same(x); if (l || s) judged++;
    if (s ? p < LIMIT.same * s : l && p < LIMIT.like * l) { skip.set(x.r, {why: "low", same: s, like: l}); continue; }
    if (l && p > LIMIT.high * l) { const w = same(x, true) || same(x, true, true); if (w && p > LIMIT.high * w) skip.set(x.r, {why: "high", same: w, like: l}); }
  }
  return {skip, judged};
}

if (process.argv[1] && process.argv[1].endsWith("price-guard.mjs") && process.argv.includes("--selftest")) {
  const bad = []; const ok = (c, what) => { if (!c) bad.push(what); };
  // a made-up register: 40 ordinary cars to compare with, then one case per rule
  const rows = [], car = (name, imp, price, o = {}) => { const r = {brand: "טויוטה יפן", name, imp, type: "P", fuel: "p", y: 2026, hp: 200, kg: 2500, price, ...o}; rows.push(r); return r; };
  for (let i = 0; i < 40; i++) car("PLAIN " + i, "יבואן " + i, 380000 + i * 2000);
  const lc = [450000, 480000, 500000].map((p, i) => car("LAND CRUISER", "מקביל " + i, p)), lcLow = car("TOYOTA LAND CRUISER", "קטן בע\"מ", 40000), lcHalf = car("LAND-CRUISER", "קטן 2", 250000);
  // one importer with many rows of a wrong price is one voice, and "בע"מ" does not make it two
  for (let i = 0; i < 17; i++) car("VAN", i % 2 ? "משלוח בע\"מ" : "משלוח", 63636); const vans = ["א", "ב", "ג"].map(i => car("VAN", i, 300000));
  // the official importer sells the small engine; parallel importers bring only the strong one
  const golf = car("GOLF", "רשמי", 130000, {hp: 110, kg: 1800}); for (const i of ["א", "ב", "ג"]) car("GOLF", i, 330000, {hp: 300, kg: 1900});
  // twenty rows of the official importer do not outvote three parallel ones
  for (let i = 0; i < 20; i++) car("E220D", "רשמי", 460000, {y: 2025}); const e = ["א", "ב", "ג", "ד"].map(i => car("E220D", i, 195000, {y: 2025}));
  // one other importer is no majority: a digit too many there does not condemn the right price, and nobody else says which of the two is wrong
  const lev = car("LEVANTE", "ראשון", 390000), lev10 = car("LEVANTE", "שני", 3900000);
  // nobody else imports it: only a price far under every like car goes
  const china = car("V27", "יחיד", 115000), hummer = car("HUMMER X3", "קטן 4", 59900);
  const armoured = car("SUPERB FL", "רשמי", 1482239), superb = ["א", "ב"].map(i => car("SUPERB", i, 280000));
  const bare = car("MODEL 3", "קטן 5", 30000, {hp: 0, kg: 0}), old = car("LAND CRUISER", "קטן 3", 40000, {y: 2019});
  const {skip, judged} = oddPrices(rows), why = r => skip.get(r)?.why || "";
  ok(why(lcLow) === "low" && lc.every(r => !why(r)), "a Land Cruiser at 40,000 goes, the others stay");
  ok(!why(lcHalf), "a price above half of the others' stays");
  ok(rows.filter(r => r.name === "VAN" && r.price === 63636).every(r => why(r) === "low") && vans.every(r => !why(r)), "17 rows of one importer do not outvote three others");
  ok(!why(golf), "a small engine is not compared with the strong ones");
  ok(e.every(r => !why(r)), "20 rows of the official importer are one voice");
  ok(!why(lev), "one other importer does not condemn a price that like cars agree with");
  ok(!why(lev10), "over like cars, but only one other importer to ask: stays");
  ok(!why(china) && why(hummer) === "low", "a cheap new car stays, a Hummer at 59,900 goes");
  ok(why(armoured) === "high" && superb.every(r => !why(r)), "the armoured Superb goes, the others stay");
  ok(!why(bare) && !why(old), "nothing to compare with: stays");
  ok(judged > rows.length * 0.9 && judged < rows.length, "judged counts the rows that had something to be compared with");
  for (const n of ["11111", "JJJJJJ", "TEST", "Toyota", "LAND ROVER", "MG"]) ok(notAName(n), n + " is not a name");
  for (const n of ["TT", "CC", "CUPRA", "SMART", "MINI", "MG4", "TOYOTA COROLLA", "TESTAROSSA", "500", "3008", "X"]) ok(!notAName(n), n + " is a name");
  ok(family("טויוטה", "TOYOTA COROLLA") === family("טויוטה יפן", "COROLLA") && family("סקודה", "SUPERB FL") === family("סקודה", "SUPERB") && family("א", "SANTA FE") === family("א", "SANTAFE") && family("א", "C3") !== family("ב", "C3"), "family");
  if (bad.length) { console.log("selftest FAILED\n- " + bad.join("\n- ")); process.exit(1); }
  console.log("selftest ok");
}
