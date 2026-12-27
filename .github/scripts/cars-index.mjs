// cars/index.json: which drawing belongs to which cars. One line for each drawing: its file (cars/<id>.json), the maker and the model as the app names them,
// the type code of its generation in the register (degem_nm), the register's word for its body where one code serves more than one, and the model years in which
// most of that model's cars on the road are of it (0 at the end: up to today). The years are worked out here, from the ministry's catalogue (branch catalog-data,
// unpacked), for a car the app knows by its name and year alone. Two more, by hand and only where needed: the first and the last model year that look like the
// drawing, when the maker changed the front or the length and the register kept the code (0: no limit).
// A new drawing: add its file and its line without the years, then
//   CAT_DIR=<folder> node .github/scripts/cars-index.mjs          (--check: says what would change and writes nothing)
// and read the codes it prints by year. One code prefix can hold a former generation, a longer body or another model altogether (Kia PH81: a Sportage and a
// Sorento), and then the code has to be written out further. Where a maker gives one code to several models, the pattern goes on to the model's name: it is
// tested on "CODE|MODEL", capitals and digits without spaces (^DB21B\\|TIGGO7PRO). A name of another model stops the run. QL in the Sportage's line is the app's
// own example car (demoRows), no car in the register has it
import fs from "node:fs";
import path from "node:path";
const FILE = "cars/index.json", dir = process.env.CAT_DIR, check = process.argv.includes("--check");
if (!dir) throw new Error("cars-index: CAT_DIR is the unpacked catalog-data branch");
const read = f => JSON.parse(fs.readFileSync(f, "utf8")), was = read(FILE), makers = read(path.join(dir, "meta.json")).makers;
// RI0 is how the register writes a third of the Rio (the page reads it so too)
const nameOf = r => String(r.kinuy_mishari || "").trim().toUpperCase().replace(/\s+/g, " ").replace(/^RI0$/, "RIO"), rowsOf = new Map();
// every version of a maker with its cars on the road
function rows(maker){
  if (rowsOf.has(maker)) return rowsOf.get(maker);
  const out = [];
  for (const [cd, m] of Object.entries(makers)) {
    if (!m.n.startsWith(maker) || !fs.existsSync(path.join(dir, "c", cd + ".json"))) continue;
    const {cols, models} = read(path.join(dir, "c", cd + ".json"));
    for (const file of new Set(Object.values(models).map(v => v[0]))) for (const x of read(path.join(dir, "c", cd, file + ".json")).rows) {
      const r = Object.fromEntries(cols.map((c, i) => [c, x[i]])), n = Number(r.mispar_rechavim_pailim) || 0;
      if (n && r.sug_degem === "P") out.push({name: nameOf(r), code: String(r.degem_nm || "").trim().toUpperCase(), body: String(r.merkav || "").trim(), y: Number(r.shnat_yitzur), n});
    }
  }
  rowsOf.set(maker, out); return out;
}
const flat = s => s.toUpperCase().replace(/[^A-Z0-9\u05d0-\u05ea]/g, "");
// one letter too many in the register's name (CAMERY)
const slip = (a, b) => b.length > 4 && a.length === b.length + 1 && [...a].some((_, i) => a.slice(0, i) + a.slice(i + 1) === b);
// is a name in the register (NEW OCTAVIA, RAV 4 HYBRID, OCTAVIYA) one of this model's, and not of a longer-named one with a drawing of its own (COROLLA CROSS)
function sameModel(name, maker, model){
  const a = flat(name), b = flat(model), long = was.cars.some(([, mk, md]) => mk === maker && flat(md) !== b && flat(md).startsWith(b) && a.includes(flat(md)));
  return !long && (/^\d+$/.test(b) ? new RegExp(`(^|\\D)${b}(\\D|$)`).test(name) : a.includes(b) || b.startsWith(a) || slip(a, b) || a.length > 5 && b.endsWith(a) || b.length > 5 && a.slice(0, 5) === b.slice(0, 5));
}
const bad = [], sum = L => L.reduce((m, r) => m.set(r.y, (m.get(r.y) || 0) + r.n), new Map());
const lines = was.cars.map(([id, maker, model, code, body = "", y0was, , from = 0, to = 0]) => {
  const re = new RegExp(code), all = rows(maker), look = all.filter(r => re.test(`${r.code}|${flat(r.name)}`) && (!body || r.body === body)), own = look.filter(r => r.y >= from && r.y <= (to || 9999)), names = new Set(own.map(r => r.name));
  if (!fs.existsSync(`cars/${id}.json`)) bad.push(`${id}: no drawing`);
  if (!own.length) bad.push(`${id}: no car with the code ${code}`);
  const strange = [...names].filter(n => !sameModel(n, maker, model));
  if (strange.length) bad.push(`${id}: the code ${code} also catches ${strange.join(", ")}`);
  const mine = sum(own), of = sum(all.filter(r => names.has(r.name)));
  return {id, maker, model, code, body, from, to, look, own, names, mine, of, top: Math.max(...of.keys()), isNew: y0was === undefined};
});
// a facelift that the register gives a name of its own (SCALA FL) is still the same model: the years of all its drawings count together
for (const a of lines) a.top = Math.max(...lines.filter(b => b.maker === a.maker && b.model === a.model).map(b => b.top));
// the look a model is sold in now. A new front that came in the middle of the newest year is on fewer of its cars than the one before it, so among the drawn looks
// of that year (when most of its cars are drawn) the last to begin is taken, once a third of the cars are of it
function soldNow(a){
  const L = lines.filter(b => b.maker === a.maker && b.model === a.model && b.top === a.top && b.mine.has(b.top)), n = b => b.mine.get(b.top) / b.of.get(b.top), since = b => Math.min(...b.mine.keys());
  if (L.reduce((s, b) => s + n(b), 0) < .5) return null;
  return L.filter(b => n(b) >= 1 / 3).sort((x, y) => since(y) - since(x))[0] || L.sort((x, y) => n(y) - n(x))[0];
}
const cars = lines.map(a => {
  const {id, maker, model, code, body, from, to, look, own, names, mine, of, top} = a;
  const ys = [...mine].filter(([y, n]) => y === top ? soldNow(a) === a : n >= .5 * of.get(y)).map(([y]) => y).sort((a, b) => a - b), y0 = ys[0] || 0, last = ys[ys.length - 1] || 0, y1 = last === top ? 0 : last;
  console.log(id.padEnd(22), String(own.reduce((a, r) => a + r.n, 0)).padStart(7), "cars", y0 ? `${y0}-${y1 || "today"}` : "never most of its model", [...names].slice(0, 6).join(", "));
  // a new line: every code it catches, year by year
  if (a.isNew) for (const c of new Set(look.map(r => r.code.slice(0, 6)))) { const L = look.filter(r => r.code.startsWith(c)); console.log("   ", c.padEnd(7), [...new Set(L.map(r => r.name))].slice(0, 3).join(", "), [...sum(L)].sort((a, b) => a[0] - b[0]).map(p => p.join(":")).join(" ")); }
  return [id, maker, model, code, body, y0, y1, ...(from || to ? [from, to] : [])];
});
if (bad.length) { console.error(bad.join("\n")); process.exitCode = 1; }
const text = `{"v":1,"cars":[\n${cars.map(c => JSON.stringify(c)).join(",\n")}\n]}\n`;
if (check) console.log(text === fs.readFileSync(FILE, "utf8") ? "no change" : "cars/index.json would change"); else if (!bad.length) fs.writeFileSync(FILE, text);
