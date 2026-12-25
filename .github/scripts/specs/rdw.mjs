// The Dutch vehicle register (RDW, opendata.rdw.nl, CC-0, no key), read in two ways:
//   brandRows(b)   the cars of a brand, grouped by name, engine, weight, sizes and year. No licence plate is asked for
//   ranges(need)   the official electric range of a few cars of each version. It stands in another table that is tied to the first by the plate alone, and the server
//                  joins no tables: so the plates of a few cars are asked for and used in the next request. They stay in memory: never in a file, a log or an error
import fs from "node:fs";
const HOST = "https://opendata.rdw.nl/resource/", CARS = "m9d7-ebf2", FUEL = "8ys7-d773";
const F = {m: "handelsbenaming", c: "cilinderinhoud", i: "inrichting", t: "toegestane_maximum_massa_voertuig", l: "lengte", w: "breedte", h: "hoogte_voertuig", b: "wielbasis", e: "massa_ledig_voertuig", g: "massa_rijklaar",
  v: "maximale_constructiesnelheid", z: "aantal_cilinders", q: "maximum_trekken_massa_geremd", u: "maximum_massa_trekken_ongeremd", s: "aantal_zitplaatsen"};
const FIRST = "datum_eerste_toelating", YEAR = `date_extract_y(${FIRST}_dt)`, SPANS = [["1990", "2009"], ["2010", "2016"], ["2017", "2021"], ["2022", "2029"]];
const sleep = ms => new Promise(r => setTimeout(r, ms)), q = s => "'" + String(s).replace(/'/g, "''") + "'";
export const hide = s => String(s).replace(/\b(?=[A-Z0-9]*\d)[A-Z0-9]{6}\b/g, "******");
export const asked = {requests: 0};

async function get(table, params, wait = 5000) {
  for (let k = 0; ; k++) {
    try {
      asked.requests++;
      const r = await fetch(HOST + table + ".json?" + new URLSearchParams(params), {signal: AbortSignal.timeout(300000), headers: {accept: "application/json"}}), x = await r.text();
      if (r.ok) return JSON.parse(x);
      const e = new Error(`RDW ${table} answered ${r.status}: ${hide(x.slice(0, 160))}`); e.final = r.status === 400 || r.status === 403 || r.status === 404; throw e;
    } catch (e) { if (e.final || k >= 4) throw new Error(hide(e.message)); await sleep(wait * 2 ** k); }
  }
}

const file = b => `${process.env.RDW_DIR}/${b.replace(/[^A-Z0-9]+/g, "_")}.json`;   // a copy to work with again and again while the rules are written
export async function brandRows(b) {
  if (process.env.RDW_DIR && fs.existsSync(file(b))) return JSON.parse(fs.readFileSync(file(b), "utf8"));
  const sel = [...Object.entries(F).map(([a, f]) => `${f} as ${a}`), YEAR + " as y", "count(*) as n"].join(","), rows = [];
  for (const [a, z] of SPANS) rows.push(...await get(CARS, {$select: sel, $where: `merk=${q(b)} and voertuigsoort in('Personenauto','Bedrijfsauto') and europese_voertuigcategorie in('M1','M1G','N1','N1G') and inrichting!='kampeerwagen' and ${FIRST} between '${a}0101' and '${z}1231'`,
    $group: [...Object.values(F), YEAR].join(","), $limit: "400000"}));
  if (process.env.RDW_DIR) { fs.mkdirSync(process.env.RDW_DIR, {recursive: true}); fs.writeFileSync(file(b), JSON.stringify(rows)); }
  return rows;
}

/* need: [[brand, [{m, c, t, y: [years]}, ...]], ...]. The answer: records {b, m, c, t, y, fuel, cls, kw, r, k, rx, kx, n}, n cars that say the same.
   r and k: range (km) and consumption (Wh a km) of an electric car; rx and kx: those of a plug-in hybrid on its battery */
const FEW = 12, MORE = 24, EACH = 250;
export async function ranges(need) {
  const out = [];
  for (const [b, L] of need) {
    const T = [...new Set(L.map(x => x.t))], M = new Set(L.map(x => [x.m, x.c, x.t].join("|"))), key = g => [g.m, +g.c || 0, +g.t].join("|"), P = new Map(), rows = [];
    const cols = `handelsbenaming as m, cilinderinhoud as c, toegestane_maximum_massa_voertuig as t, ${YEAR} as y`, by = `handelsbenaming, cilinderinhoud, toegestane_maximum_massa_voertuig, ${YEAR}`;
    for (let i = 0; i < T.length; i += 60) rows.push(...await get(CARS, {$select: `${cols}, date_extract_m(${FIRST}_dt) as mo, min(kenteken) as a, max(kenteken) as b, count(*) as n`, $where: `merk=${q(b)} and voertuigsoort='Personenauto' and toegestane_maximum_massa_voertuig in(${T.slice(i, i + 60).join(",")}) and ${FIRST} between '20110101' and '20291231'`,
      $group: `${by}, date_extract_m(${FIRST}_dt)`, $limit: "50000"}));
    // two cars a month of every version; of one with few months on the road, two a day
    const G = rows.filter(g => M.has(key(g))), had = new Map();
    for (const g of G) { const k = key(g) + "|" + g.y, v = had.get(k) || {p: 0, n: 0, g}, two = new Set([g.a, g.b]); for (const p of two) P.set(p, g); v.p += two.size; v.n += +g.n; had.set(k, v); }
    const few = [...had.values()].filter(v => v.p < FEW && v.n > v.p);
    for (let i = 0; i < few.length; i += 25) {
      const day = await get(CARS, {$select: `${cols}, ${FIRST} as d, min(kenteken) as a, max(kenteken) as b`, $where: `merk=${q(b)} and voertuigsoort='Personenauto' and (` + few.slice(i, i + 25).map(v => `(handelsbenaming=${q(v.g.m)} and toegestane_maximum_massa_voertuig=${+v.g.t} and ${FIRST} between '${+v.g.y}0101' and '${+v.g.y}1231')`).join(" or ") + ")", $group: `${by}, ${FIRST}`, $limit: "20000"}), got = new Map();
      for (const g of day) { const k = key(g) + "|" + g.y; if (M.has(key(g))) for (const p of new Set([g.a, g.b])) if ((got.get(k) || 0) < MORE && !P.has(p)) { got.set(k, (got.get(k) || 0) + 1); P.set(p, g); } }
    }
    const all = [...P.keys()], parts = [], car = new Map(), agg = new Map(); for (let i = 0; i < all.length; i += EACH) parts.push(all.slice(i, i + EACH));
    for (let i = 0; i < parts.length; i += 4) for (const R of await Promise.all(parts.slice(i, i + 4).map(z => get(FUEL, {$select: "kenteken as p,brandstof_omschrijving as f,actie_radius_enkel_elektrisch_wltp as r,elektrisch_verbruik_enkel_elektrisch_wltp as k,actie_radius_extern_opladen_wltp as rx,elektrisch_verbruik_extern_opladen_wltp as kx,netto_max_vermogen_elektrisch as kw,klasse_hybride_elektrisch_voertuig as cls",
      $where: `kenteken in(${z.map(q).join(",")})`, $limit: "50000"})))) for (const f of R) (car.get(f.p) || car.set(f.p, []).get(f.p)).push(f);
    for (const [p, g] of P) { const S = car.get(p) || [], one = k => { for (const f of S) if (+f[k]) return +f[k]; return 0; }, cls = (S.find(f => f.cls) || {}).cls || "";
      const rec = JSON.stringify({b, m: g.m, c: +g.c || 0, t: +g.t, y: +g.y, fuel: S.map(f => f.f === "Elektriciteit" ? "E" : "F").sort().join(""), cls, kw: one("kw"), r: one("r"), k: one("k"), rx: one("rx"), kx: one("kx")}); agg.set(rec, (agg.get(rec) || 0) + 1); }
    for (const [k, n] of agg) out.push({...JSON.parse(k), n});
  }
  return out;
}
