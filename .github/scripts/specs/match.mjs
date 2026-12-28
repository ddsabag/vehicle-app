// the Dutch vehicle register beside ours: which of its rows are the same version as a version of our catalogue, and what they agree on. No licence plate is read here
import {core, plain, ALIAS} from "./names.mjs";
// our maker, as makeOf reads it (brands.mjs, from index.html), -> the register's brand names. KGM stands twice: the page called it "קיי ג'י מובילי" until the version of 1/2027
export const MERK = {"טויוטה": ["TOYOTA"], "קיה": ["KIA"], "מזדה": ["MAZDA"], "מיצובישי": ["MITSUBISHI"], "סקודה": ["SKODA"], "יונדאי": ["HYUNDAI"], "קופרה": ["CUPRA", "SEAT"], "פורד": ["FORD"], "ניסאן": ["NISSAN"], "הונדה": ["HONDA"], "BYD": ["BYD"], "סוזוקי": ["SUZUKI"],
  "סובארו": ["SUBARU"], "שברולט": ["CHEVROLET"], "פיג'ו": ["PEUGEOT"], "רנו": ["RENAULT"], "סיטרואן": ["CITROEN"], "אופל": ["OPEL"], "דאצ'יה": ["DACIA"], "וולבו": ["VOLVO"], "לקסוס": ["LEXUS"], "אאודי": ["AUDI"],   "דיימלר קרייזלר": ["CHRYSLER", "MERCEDES-BENZ", "JEEP", "DODGE"], "דייהטסו": ["DAIHATSU"], "MG": ["MG"], "צ'רי": ["CHERY"], "JAECOO": ["JAECOO"], "אומודה": ["OMODA"], "ג'ילי": ["GEELY"], "XPeng": ["XPENG"], "זיקר": ["ZEEKR"], "ג'יפ": ["JEEP"], "קרייזלר": ["CHRYSLER", "DODGE", "JEEP"],
  "דיפאל": ["DEEPAL"], "סרס": ["SERES"], "סאנגיונג": ["SSANGYONG"], "אורה": ["ORA"], "אלפא רומיאו": ["ALFA ROMEO"], "קאדילאק": ["CADILLAC"], "סמארט": ["SMART"], "דונגפנג": ["DONGFENG"], "סקיוול": ["SKYWELL"], "ביואיק": ["BUICK"], "ליפמוטור": ["LEAPMOTOR"], "איווייס": ["AIWAYS"], "איון": ["AION"], "מקסוס": ["MAXUS"],
  "פורשה": ["PORSCHE"], "יגואר": ["JAGUAR"], "וויה": ["VOYAH"], "פולסטאר": ["POLESTAR"], "איויאיסי": ["EVEASY"], "מיני": ["MINI"], "אינפיניטי": ["INFINITI"], "מזארטי": ["MASERATI"], "איסוזו": ["ISUZU"], "דודג'": ["DODGE"], "סאאב": ["SAAB"], "לנצ'יה": ["LANCIA"], "דייהו": ["DAEWOO"],
  // brands that changed their name there, or are written under two names
  BMW: ["BMW", "BMW I", "MINI"], "סיאט": ["SEAT", "CUPRA"], "לינק אנד קו": ["LYNK&CO"], "קיי ג'י מובילי": ["KG MOBILITY", "SSANGYONG"], KGM: ["KG MOBILITY", "SSANGYONG"], "לנדרובר": ["LAND ROVER", "JAGUAR LAND ROVER"], "רובר": ["LAND ROVER", "JAGUAR LAND ROVER", "ROVER"], DS: ["DS", "DS AUTOMOBILES", "CITROEN"], "מרצדס-בנץ": ["MERCEDES-BENZ", "MERCEDES-AMG", "MERCEDES"], "טסלה": ["TESLA", "TESLA MOTORS"], "פולקסווגן": ["VOLKSWAGEN", "VW"], "פיאט": ["FIAT", "ABARTH"]};
const cls = b => /^סד/.test(b) ? "s" : /^סט/.test(b) ? "w" : /^הצ/.test(b) ? "h" : /^קופה-קבר|^קבריו/.test(b) ? "k" : /^קופה/.test(b) ? "c" : /^פנאי/.test(b) ? "u" : /^MPV/.test(b) ? "m" : "?";
const dutch = i => i === "sedan" ? "s" : i === "stationwagen" ? "w" : i === "hatchback" ? "h" : i === "cabriolet" ? "k" : i === "coupe" ? "c" : i === "MPV" ? "m" : "?";
const memo = {};
// the register's grouped rows of a brand, as rdw.mjs read them (setBrand); a row: m name, c engine, i body, t gross weight, l w h b sizes in cm, e empty weight, v top speed, z cylinders, q u towing, s seats, y first year on the road, n cars
export function setBrand(b, rows) { memo[b] = (() => { const D = rows.map(x => ({m: String(x.m || ""), c: +x.c || 0, i: dutch(x.i), t: +x.t || 0, l: +x.l || 0, w: +x.w || 0, h: +x.h || 0, b: +x.b || 0, e: +x.e || 0, g: +x.g || 0, v: +x.v || 0, z: +x.z || 0, q: +x.q || 0, u: +x.u || 0, s: +x.s || 0, y: +x.y || 0, n: +x.n || 0}));
  const F = new Map(); for (const r of D) { let k = F.get(r.m); if (k === undefined) F.set(r.m, k = core(r.m, b)); r.f = k; } return D; })(); }
export const brand = b => memo[b] || [];
export const forget = () => { for (const k of Object.keys(memo)) delete memo[k]; nameMemo.clear(); longer.clear(); OURS = null; };
// our own names of a maker: a longer one that begins with a shorter one is another model
let OURS = null; const longer = new Map();
export function learn(C) { OURS = {}; for (const r of C) (OURS[r.mk] ||= new Set()).add(r.name); }
const OTHER = /^(CROSS|VERSO|PLUS|X\d?|PICASSO|CACTUS|AIRCROSS|SPACETOURER|ALLSPACE|SPORTSVAN|SPORTWAGEN|GRAND|MAXI|MAX|GT86|COUPE|CABRIO|CC|TOURER|VAN|LONG|SPACEBACK|SCOUT|SPORTBACK|FASTBACK|ALLROAD|QUATTROPORTE|XL|ACTIVE|LIFE|CONNECT|CUSTOM|COURIER)/;
function longerOf(mk, b, c) { const k = mk + "|" + b + "|" + c; let s = longer.get(k); if (!s) { s = [...new Set([...(OURS && OURS[mk] || [])].map(n => core(n, b)))].filter(x => x.length > c.length && x.startsWith(c)); longer.set(k, s); } return s; }
// electric models whose longer names say the battery or the power, not another model: the power and the weight tell those apart
const BATTERY = [[/סקודה/, /^ENYAQ(COUPE)?$/], [/פולקסווגן/, /^ID[3457]$/], [/אאודי/, /^Q[468]ETRON|^ETRON/], [/פולסטאר/, /^2$/]];
const nameMemo = new Map();
export function namesOf(mk, raw, name) { const a = ALIAS.find(x => x[0].test(mk) && x[1].test(name)); return !a || !a[2] ? [name] : a[2] === 1 ? [name.match(a[1])[1] || name.match(a[1])[0]] : a[2]; }
export function byName(mk, name) { const key = mk + "|" + name; if (nameMemo.has(key)) return nameMemo.get(key); const B = MERK[mk] || []; let hit = [];
  const own = plain(name).replace(/([A-Z])0(?=[A-Z ]|$)/g, "$1O");
  for (const nm of namesOf(mk, mk, own)) { let any = false;
    for (const b of B) { const D = brand(b); if (!D.length) continue; const c = core(nm, b); if (!c) continue;
      const re = new RegExp("^" + c + (/\d$/.test(c) ? "(?!\\d)" : c.length < 3 ? "(?![A-Z])" : "")), L = longerOf(mk, b, c).filter(x => x !== core(own, b) && !(BATTERY.some(z => z[0].test(mk) && z[1].test(c)) && /^(\d+X?|PRO|PURE|PLUS|PERFORMANCE|PREMIUM|MAX|KW|GTX|RS|4MOTION)*$/.test(x.slice(c.length))));
      const h = D.filter(r => re.test(r.f) && !L.some(x => r.f.startsWith(x)) && !(r.f.length > c.length && OTHER.test(r.f.slice(c.length)) && !OTHER.test(core(own, b).slice(c.length) || "-"))); if (h.length) any = true; hit.push(...h); } }
  nameMemo.set(key, hit); return hit; }
export const bodyOk = (ours, r) => { const o = cls(ours); return o === "s" ? r.i === "s" : o === "w" ? r.i === "w" : o === "k" ? r.i === "k" : r.i !== "s" && r.i !== "k" && (r.i !== "w" || o === "u" || o === "m"); };   // that register writes many off-roaders as station wagons
export const FIELDS = {l: 2, w: 2, h: 3, b: 2, e: 25, g: 25, v: 3, z: 0};
export const elec = r => /חשמל/.test(r.fuel) && !/\//.test(r.fuel);
export function pick(rows, f, tol = FIELDS[f]) { const by = new Map(); let tot = 0; for (const r of rows) if (r[f]) { by.set(r[f], (by.get(r[f]) || 0) + r.n); tot += r.n; } if (!tot) return null; let top = 0, n = 0; for (const [v, k] of by) if (k > n) { n = k; top = v; } let near = 0; for (const [v, k] of by) if (Math.abs(v - top) <= tol) near += k; return {v: top, share: near / tot, n: tot}; }
// a weight changes a little with every piece of equipment: the 50 kg wide band that holds the most cars, and its middle, as near to their mean as the band lets it
export function band(rows, f, tol) { const by = new Map(); let t = 0, m = 0; for (const r of rows) if (r[f]) { by.set(r[f], (by.get(r[f]) || 0) + r.n); t += r.n; m += r.n * r[f]; } if (!t) return null; m /= t; const V = [...by].sort((a, b) => a[0] - b[0]); let best = 0, at = 0;
  for (let c = V[0][0]; c <= V.at(-1)[0]; c++) { let n = 0; for (const [v, k] of V) if (Math.abs(v - c) <= tol) n += k; if (n > best || (n === best && Math.abs(c - m) < Math.abs(at - m))) { best = n; at = c; } } return {v: at, share: best / t, n: t}; }
const sum = a => a.reduce((s, x) => s + x.n, 0);
const engine = r => { const cc = elec(r) ? 0 : r.cc; return x => cc ? Math.abs(x.c - cc) <= 3 : !x.c && !x.z; };
const narrow = (r, H) => { const B = H.filter(x => bodyOk(r.body, x)); if (B.length) H = B; for (const f of ["q", "s"]) if (r[f]) { const S = H.filter(x => x[f] === r[f]); if (S.length) H = S; } return H; };
// a commercial car with four seats and more weighs about 100 kg more than a van with two or three of the same name, engine and gross weight: its own weight is read from cars like it alone
const cabin = r => r.type === "M" && r.s > 0 ? x => !(x.s > 0) || (r.s > 3) === (x.s > 3) : () => true;
// 1. the same version, first on the road at about the same time
let LIM = null; export const limit = (f, lim) => { LIM = lim; try { return f(); } finally { LIM = null; } };
const rowsOf = r => { const H = byName(r.mk, r.name); return LIM ? H.filter(x => x.y >= LIM[0] && x.y <= LIM[1] && !(LIM[2] && LIM[2](x))) : H; };
export function near(r, tol = 15) { const N = rowsOf(r).filter(engine(r)); if (!N.length || !r.t) return [];
  let W = N.filter(x => x.t === r.t); if (!W.some(x => Math.abs(x.y - r.y) <= 1)) W = N.filter(x => Math.abs(x.t - r.t) <= tol);
  let H = W.filter(x => x.y >= r.y && x.y <= r.y + 1); if (sum(H) < 3) H = W.filter(x => x.y >= r.y - 1 && x.y <= r.y + 2); return H.length ? narrow(r, H) : []; }
// 2. the same version some years away: the same weight, engine and wheelbase is the same generation. The register writes sizes only since about 2016
export function far(r, b) { const N = rowsOf(r).filter(engine(r)).filter(x => x.t === r.t && Math.abs(x.y - r.y) <= 7 && Math.abs(x.y - r.y) > 1 && (!b || !x.b || Math.abs(x.b - b) <= 1)); return N.length ? narrow(r, N) : []; }
// 3. the same name, body and wheelbase within a few years: the same generation, another engine or trim
export function gen(r, b, but) { return b ? byName(r.mk, r.name).filter(x => x.b && Math.abs(x.b - b) <= 1 && Math.abs(x.y - r.y) <= 4 && bodyOk(r.body, x) && (!but || !(x.t === r.t && engine(r)(x)))) : []; }
// 4. the same name and body in the same year or the next
export function fam(r, but) { const N = byName(r.mk, r.name).filter(x => bodyOk(r.body, x) && (!but || !(x.t === r.t && engine(r)(x)))); let H = N.filter(x => x.y >= r.y && x.y <= r.y + 1); if (sum(H) < 5) H = N.filter(x => x.y >= r.y - 1 && x.y <= r.y + 2); return H; }

/* one answer a field: {v, k} with the level it came from (1-5), or 0. A value has to be one that other cars of the name wear too: a single car typed wrong in the
   Dutch register (a Picanto 153 cm wide) is not an answer */
export function answer(r, but = 0) {
  const N = but === 1 ? [] : near(r), all = rowsOf(r).filter(x => Math.abs(x.y - r.y) <= 3 && bodyOk(r.body, x)), out = {};
  const sup = (f, v) => { let a = 0, t = 0; for (const x of all) if (x[f]) { t += x.n; if (Math.abs(x[f] - v) <= Math.max(1, FIELDS[f])) a += x.n; } return t ? a / t : 0; };
  // weight and speed belong to an engine: there the others are the cars of the name with that engine
  const same = rowsOf(r).filter(x => Math.abs(x.y - r.y) <= 4 && engine(r)(x) && bodyOk(r.body, x)), wide = {e: 90, v: 12}, share2 = (f, v, w = wide[f]) => { let a = 0, t = 0; for (const x of same) if (x[f]) { t += x.n; if (Math.abs(x[f] - v) <= w) a += x.n; } return t ? a / t : 0; };
  const sane = (f, v) => f === "e" ? r.t > 0 && v > .5 * r.t && v < .93 * r.t : f === "v" ? v >= 100 && v <= 340 : true;
  const good = (f, p, share, n) => { if (!p || p.share < share || !sane(f, p.v)) return 0; const s = wide[f] ? share2(f, p.v) : f === "z" ? 1 : sup(f, p.v); return (p.n >= n || (f === "e" ? share2(f, p.v, 40) >= .5 : s >= .2)) && s >= .05 ? p.v : 0; };
  const NB = near(r), pb = pick(NB, "b"), b1 = pb && pb.share >= .8 ? pb.v : 0;
  const F2 = far(r, b1).filter(x => Math.abs(x.y - r.y) <= 4), pb2 = pick(F2, "b"), b = b1 || (pb2 && pb2.share >= .95 && pb2.n >= 3 ? pb2.v : 0);
  const eng = engine(r), own = x => x.t === r.t && eng(x), G = b ? rowsOf(r).filter(x => x.b && Math.abs(x.b - b) <= 1 && bodyOk(r.body, x) && !(but && own(x))) : [];
  const Fm = rowsOf(r).filter(x => bodyOk(r.body, x) && !(but && own(x)));
  for (const f of ["l", "w", "h", "b", "e", "v", "z"]) { const T = {l: 1, w: 1, h: 2, b: 1}[f] ?? FIELDS[f]; let v = 0, k = 0;
    const one = f === "e" ? R => band(R, f, FIELDS.e) : R => pick(R, f, T);
    if ((v = good(f, f === "e" ? one(N.filter(cabin(r))) : pick(N, f), .8, 3))) k = 1;
    if (!k && b && !but && (v = good(f, one(F2), .9, 3))) k = 2;
    // our register's gross weight is now and then the empty one (a Mazda 3 of 2011: 1,277 kg), so no car there wears it and theirs is far higher: the cars of the name with that engine and body say the weight
    if (!k && f === "e" && (but || !N.length)) { const S = same.filter(x => Math.abs(x.y - r.y) <= 1 && !(but && x.t === r.t)), p = one(S), g = pick(S, "t", 60); if (p && p.n >= 10 && p.share >= .9 && (but || (r.t && r.t < .85 * g.v && r.t < 1.2 * p.v))) { v = p.v; k = 3; } }
    if (!k && "lwhb".includes(f)) {
      if (b && f === "b") { v = b; k = 2; }
      for (const d of [1, 2, 3]) if (!k && b) { const p = pick(G.filter(x => Math.abs(x.y - r.y) <= d), f, T); if (p && p.n >= 5) { if (p.share >= .95) { v = p.v; k = 3; } break; } }
      if (!k && !b) { const A = Fm.filter(x => x.y >= r.y && x.y <= r.y + 1), p = pick(A, f, T); if (p && p.share >= .95 && p.n >= 5 && A.filter(eng).reduce((s, x) => s + x.n, 0) >= 3) { v = p.v; k = 4; }
        if (!k) { const W = Fm.filter(x => Math.abs(x.y - r.y) <= 2), q = pick(W, f, T); if (q && q.share >= .97 && q.n >= 20 && new Set(W.filter(x => x[f]).map(x => x.y)).size >= 4) { v = q.v; k = 5; } } } }
    out[f] = k ? {v, k} : null; }
  return out; }
