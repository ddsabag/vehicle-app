// Which prices of the ministry's price list must not set the price of a model, and which model names are not names. Used by models.mjs, whose list feeds
// the search by budget (filterGroups in index.html), the similar cars and the list-price line of the model pages (pages.mjs). All of them show a
// model's lowest price, so there one row sets the price of the whole model.
//   node .github/scripts/price-guard.mjs --selftest
// Why (23.12.2026, reported by the design thread): the search "SUV עד 100 אלף" held five results, and all five were single cars typed wrong: a Land Cruiser
// at 40,000, a Suburban at 55,000, a Toyota called "11111" at 50,000. The register holds what was typed: a price in another currency, a digit too few or
// too many, a price before tax. Official importers have such rows too (a Range Rover at 138,000).
// The thresholds were read off all 103,877 priced rows (22.12.2026), not guessed. Two questions, two functions.
// oddPrices, a price no buyer was ever asked for:
//   same  the price against the same model with a similar engine power, a year or two either way, from at least two other importers (one voice each, so
//         an importer with 17 rows of one wrong price does not outvote the others). Skipped under 0.5: no official importer's price with a car on the
//         road stands under 0.55 (Outlander 2021), and what stands under 0.5 is mostly a single car at a third of everybody's price.
//   like  the price against cars of the same type and fuel, power and weight within 15%, a year either way. It only decides when nobody else imports
//         the model. Skipped under 0.25: the cheapest true ones start at 0.28 (a Shelby Mustang, and just above it iCar V27 and Wey Coffee 01).
//   high  over 3 times both: a digit too many (Wrangler 3,540,000), and the armoured Superb at 1,482,239, a true price that is nobody's list price.
// 104 of the 103,877 rows are skipped, on 119 cars.
// fewPrices, a price hardly anybody paid: an importer who brought two Yaris Cross at 110,000 made it "from 110,000", and the other 17,987 cost 158,990 and
// up (Niro 120,000 for 176,900, RAV4 150,000 for 209,990). The row may be true and stays true on that car's own page; it does not speak for the model.
//   A price counts when its importer has at least 5% of the model's cars on the road (same fuel, two years back to one ahead) or more than anybody else, or
//   when at least 5% of the cars of its own year and the ones beside it cost that or less. Below 50 cars there is nothing to measure and every price
//   counts. An importer's own new cheaper trim counts from its first day, because the share is the importer's and not the row's.
//   Why 5%, and why the buyers too: 2% let through a Corolla at 100,000 (18 cars, everybody else from 120,000), and 5% alone put the GLC 300 Coupe at
//   529,000, when one buyer in ten had paid 470,000 or less, to importers of 2% to 4% each.
//   Asked twice: per fuel, for the price of each fuel, and over the whole model, for its own price (a plug-in Wrangler at 195,000, the others from 260,000).
//   Measured on the 374 models with 100 cars or more in their last two years (23.12.2026): the list starts over 10% under what the cheapest 5% of the cars
//   cost for 13 of them (11 of those are a trim of the model's biggest importer), and over 10% above the cheapest tenth for 6, whose newest year is dearer.
//   The list before this file: 50 and 7, out of 348.
// priceYears, whose price it is today: a model year that has not begun sets no price. Its first rows come in the autumn before, often one costly version
// of a small importer: on 23.12.2026 the only Golf of 2027 cost 425,000, and the ones people were buying cost from 169,900. Until the end of March last
// year's cars are still sold beside the new ones, and the lowest price of both years counts.
// lastYear, the year the app shows beside that price: it waits in the same way, so a price of 2026 does not stand beside "2027".

export const LIMIT = {same: 0.5, like: 0.25, high: 3}, FEW = {share: 0.05, cars: 50};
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
// "שם החברה בע"מ" and "שם החברה" are one importer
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

/* the same rows with act (cars on the road at that model code and year): Map(row -> the lowest price of the importers who do bring the model) of the
   prices to leave out. skip: what oddPrices left out, which is no measure for anything. whole: all the fuels of the model weighed together */
export function fewPrices(rows, skip = new Map(), whole = false) {
  const fam = new Map(), few = new Map(), sum = a => a.reduce((n, x) => n + (x.r.act || 0), 0);
  for (const r of rows) if (r.price > 0 && r.y && r.fuel && !skip.has(r)) add(fam, family(r.brand, r.name) + (whole ? "" : "|" + r.fuel), {r, i: importer(r.imp)});
  for (const all of fam.values()) {
    const years = new Map();
    for (const x of all) {
      let w = years.get(x.r.y);
      if (!w) {
        const win = all.filter(o => o.r.y >= x.r.y - 2 && o.r.y <= x.r.y + 1), cars = sum(win), by = new Map(); for (const o of win) add(by, o.i, o);
        const share = cars >= FEW.cars ? [...by].map(([i, a]) => [i, sum(a) / cars]).sort((a, b) => b[1] - a[1]) : [], main = new Set(share.filter(([, s], n) => !n || s >= FEW.share).map(([i]) => i));
        // their lowest price of that same year, else of the nearest one: a year apart can be another generation (the E-Class of 2024)
        const base = [0, -1, 1, -2].map(d => win.filter(o => main.has(o.i) && o.r.y === x.r.y + d).map(o => o.r.price)).find(a => a.length);
        years.set(x.r.y, w = {win, main, base: base ? Math.min(...base) : 0});
      }
      if (w.main.has(x.i) || x.r.price >= w.base) continue;
      // what buyers paid is read off the car's own year and the ones beside it: two years back it was often another generation, and cheaper
      const paid = w.win.filter(o => o.r.y >= x.r.y - 1), n = sum(paid);
      if (!n || sum(paid.filter(o => o.r.price <= x.r.price)) < FEW.share * n) few.set(x.r, w.base);
    }
  }
  return few;
}

/* the model years whose prices speak for a model on that day, out of the years that have one: the newest that has begun (a model with nothing but next
   year's cars: that), and until the end of March the year before it as well */
export function priceYears(years, now, month) {
  const begun = years.filter(y => y <= now), l = begun.length ? begun : years; if (!l.length) return [];
  const y = Math.max(...l); return month <= 3 && y === now && l.includes(y - 1) ? [y, y - 1] : [y];
}
/* a name's last model year, row after row (0: none yet): the newest that has begun, next year's only when there is no other */
export const lastYear = (last, y, now) => !last ? y : last > now === y > now ? Math.max(last, y) : Math.min(last, y);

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
  // who sets the price of a model: 17,000 cars of one importer and two of another
  const f = [], fcar = (imp, price, act, o = {}) => { const r = {brand: "טויוטה", name: "YARIS CROSS", imp, fuel: "p", y: 2026, price, act, ...o}; f.push(r); return r; };
  const main1 = fcar("רשמי", 158990, 9000, {y: 2025}), main2 = fcar("רשמי בע\"מ", 163990, 8000), two = fcar("קטן", 110000, 2), near = fcar("קטן", 149000, 1), dear = fcar("קטן", 189000, 1), trim = fcar("רשמי", 129900, 0, {y: 2027});
  const some = fcar("בינוני", 120000, 700, {name: "RAV4"}); fcar("רשמי", 209990, 9000, {name: "RAV4"});
  const rareA = fcar("קטן", 300000, 1, {name: "SEQUOIA"}), rareB = fcar("קטן 2", 600000, 20, {name: "SEQUOIA"}), other = fcar("קטן", 110000, 2, {fuel: "e"});
  let few = fewPrices(f);
  ok(!few.has(trim) && few.get(two) === 163990, "a new cheaper trim of the importer who sells the model counts from its first day, and is no measure for the year before");
  f.splice(f.indexOf(trim), 1); few = fewPrices(f);
  ok(few.get(two) === 163990 && few.get(near) === 163990 && few.size === 2 && ![main1, main2, dear, some, rareA, rareB, other].some(r => few.has(r)), "the two cars at 110,000 and the one at 149,000 do not speak for the model, a dearer one takes nothing away");
  ok(fewPrices(f, new Map([[main1, 1], [main2, 1]])).size === 0, "a price left out as wrong is no measure");
  // a small importer far under everybody else: 3% of the cars do not make the price, and the same price does once other importers' buyers paid it too
  const g = [], gcar = (imp, price, act, o = {}) => { const r = {brand: "טויוטה", name: "COROLLA", imp, fuel: "p", y: 2026, price, act, ...o}; g.push(r); return r; };
  gcar("רשמי", 159990, 700); gcar("בינוני", 145000, 90); const cheap = gcar("קטן", 100000, 25);
  ok(fewPrices(g).get(cheap) === 145000, "3% of the cars do not make a model's price");
  for (const i of ["א", "ב"]) gcar(i, 99000, 20, {y: 2024});
  ok(fewPrices(g).has(cheap), "what buyers paid two years back is not what they pay now");
  for (const i of ["ג", "ד"]) gcar(i, 99000, 20);
  ok(!fewPrices(g).has(cheap), "a price that one buyer in twenty paid, whoever the importer was, does");
  // nobody holds 5%: the biggest one still speaks for the model
  const h = Array.from({length: 40}, (_, i) => ({brand: "פורשה", name: "MACAN", imp: "יבואן " + i, fuel: "e", y: 2026, price: 500000 + i * 1000, act: i ? 5 : 9})), odd = {brand: "פורשה", name: "MACAN", imp: "אחר", fuel: "e", y: 2026, price: 300000, act: 1}; h.push(odd);
  ok(fewPrices(h).get(odd) === 500000 && fewPrices(h).size === 1, "many small importers: the biggest one is the measure");
  // one plug-in among four hundred petrol cars: a price of its fuel, not of the model
  const j = [{brand: "ג'יפ", name: "WRANGLER", imp: "ראשון", fuel: "p", y: 2026, price: 295000, act: 400}, {brand: "ג'יפ", name: "WRANGLER", imp: "שני", fuel: "h", y: 2026, price: 195000, act: 1}];
  ok(fewPrices(j).size === 0 && fewPrices(j, new Map(), true).get(j[1]) === 295000, "over the whole model a single plug-in does not make the price");
  const yrs = (a, now, m) => priceYears(a, now, m).join();
  ok(yrs([2025, 2026, 2027], 2026, 12) === "2026" && yrs([2026, 2027], 2027, 1) === "2027,2026" && yrs([2026, 2027], 2027, 3) === "2027,2026" && yrs([2026, 2027], 2027, 4) === "2027", "next year's prices wait for the year, and last year's count until the end of March");
  ok(yrs([2027], 2026, 12) === "2027" && yrs([2024, 2025], 2026, 12) === "2025" && yrs([2024, 2025], 2026, 1) === "2025" && yrs([], 2026, 5) === "", "a model with nothing but next year's cars, one no longer sold, and one without a price");
  const last = (a, now) => a.reduce((l, y) => lastYear(l, y, now), 0);
  ok(last([2025, 2027, 2026], 2026) === 2026 && last([2027, 2026], 2026) === 2026 && last([2026, 2027], 2027) === 2027 && last([2027], 2026) === 2027 && last([2019, 2015], 2026) === 2019, "the last year waits for its year too, whatever the order of the rows");
  for (const n of ["11111", "JJJJJJ", "TEST", "Toyota", "LAND ROVER", "MG"]) ok(notAName(n), n + " is not a name");
  for (const n of ["TT", "CC", "CUPRA", "SMART", "MINI", "MG4", "TOYOTA COROLLA", "TESTAROSSA", "500", "3008", "X"]) ok(!notAName(n), n + " is a name");
  ok(family("טויוטה", "TOYOTA COROLLA") === family("טויוטה יפן", "COROLLA") && family("סקודה", "SUPERB FL") === family("סקודה", "SUPERB") && family("א", "SANTA FE") === family("א", "SANTAFE") && family("א", "C3") !== family("ב", "C3"), "family");
  if (bad.length) { console.log("selftest FAILED\n- " + bad.join("\n- ")); process.exit(1); }
  console.log("selftest ok");
}
