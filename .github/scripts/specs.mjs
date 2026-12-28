// Builds specs/<tozeret_cd>.json: what the ministry's registers do not say about a car. Size, empty weight, top speed, cylinders, electric range and consumption, 0-100.
//   node .github/scripts/specs.mjs <catalogue dir>    out/specs/*.json, checked against the published specs/
//   node .github/scripts/specs.mjs --selftest         offline, with made-up registers
// Sources: the Dutch vehicle register (CC-0) for a version sold there too (the same name, engine, gross weight and year: specs/match.mjs), the makers' published sizes from Wikipedia's tables
// (CC BY-SA 4.0: specs/generations.json, specs/extra.mjs) that also judge the first, and the 0-100 figures of specs/accel.json (the same licence) or their reckoning (specs/accel.mjs). See specs/README.md.
// A figure the sources do not agree on is 0, and the page shows no line for it.
//   {"d": the day this file last changed, "f": the fields, "rows": [[...]], "m": {"P248": {"2022": 0}}}    type and model code -> model year -> row
//   l w h b   length, width without mirrors, height, wheelbase, cm      e   weight ready to drive without a driver, kg      v   top speed, km/h      z   cylinders
//   r k       official electric range, km, and the consumption of an all-electric car, kWh per 100 km      a am   0-100 km/h in seconds; am 1 = the maker's figure, 0 = reckoned
//   u         the least a total weight of this version can be, kg, where it is not e + 280: the ministry's list holds an empty weight in the total's place for some (specs/weight.mjs)
// It also writes the page that names the sources, sources/index.html (specs/sources.mjs), with specs/sources.json, the articles this build used.
// Runs monthly after the model names (models.yml, job specs). SKIP_GATE=1 writes the files even when the check finds them incomplete or far off the published ones.
import fs from "node:fs";
import path from "node:path";
import {makeOf} from "./brands.mjs";
import {MERK, setBrand, brand, learn, forget, elec} from "./specs/match.mjs";
import {learnCodes} from "./specs/published.mjs";
import {final, dutch, forgetSizes, learnSizes, USED} from "./specs/sizes.mjs";
import {extra} from "./specs/extra.mjs";
import {wanted, setRanges, electric, plugged} from "./specs/range.mjs";
import {accel} from "./specs/accel.mjs";
import {weigh, emptied} from "./specs/weight.mjs";
import {page} from "./specs/sources.mjs";
import * as rdw from "./specs/rdw.mjs";

export const FIELDS = ["l", "w", "h", "b", "e", "v", "z", "r", "k", "a", "am", "u"];
const LIMITS = {l: [220, 720], w: [120, 250], h: [100, 330], b: [140, 480], e: [300, 4500], v: [40, 420], z: [2, 16], r: [15, 1100], k: [8, 60], a: [1.8, 40]};
const num = v => Number(v) || 0, HERE = path.dirname(new URL(import.meta.url).pathname);

/* our side: a row for every maker code, model code, type and year of the ministry's catalogue, with the cars on the road */
export function readCatalogue(dir) {
  const out = [];
  for (const f of fs.readdirSync(dir + "/c")) {
    if (!/^\d+\.json$/.test(f)) continue;
    const h = JSON.parse(fs.readFileSync(`${dir}/c/${f}`, "utf8")), at = Object.fromEntries(h.cols.map((x, i) => [x, i])), sub = `${dir}/c/${f.slice(0, -5)}`;
    if (!fs.existsSync(sub)) continue;
    for (const k of ["sug_degem", "degem_cd", "shnat_yitzur", "kinuy_mishari", "nefah_manoa", "delek_nm", "mishkal_kolel", "merkav", "koah_sus", "mispar_rechavim_pailim"]) if (!(k in at)) throw new Error("the catalogue has no column " + k);
    for (const p of fs.readdirSync(sub)) for (const r of JSON.parse(fs.readFileSync(`${sub}/${p}`, "utf8")).rows) {
      const g = k => r[at[k]], s = k => String(g(k) ?? "").replace(/\s+/g, " ").trim();
      out.push({cd: h.cd, mk: makeOf(h.n), raw: h.n, code: g("degem_cd"), type: s("sug_degem"), y: num(g("shnat_yitzur")), name: s("kinuy_mishari").toUpperCase(), nm: s("degem_nm"), trim: s("ramat_gimur"), cc: num(g("nefah_manoa")), fuel: s("delek_nm"), tech: s("technologiat_hanaa_nm"),
        t: num(g("mishkal_kolel")), body: s("merkav"), hp: num(g("koah_sus")), q: num(g("kosher_grira_im_blamim")), u: num(g("kosher_grira_bli_blamim")), s: num(g("mispar_moshavim")), d: num(g("mispar_dlatot")), drive: s("hanaa_nm"), auto: num(g("automatic_ind")), n: num(g("mispar_rechavim_pailim"))});
    }
  }
  return out;
}

// the register writes only the brand for these cars, and the version's code says which model it is
const CUPRA = [[/^K1/, "BORN"], [/^KM/, "FORMENTOR"], [/^K[LU]/, "LEON"], [/^5FP|^KH/, "ATECA"]];
const named = r => { if (r.name === "CUPRA" && /סיאט|קופרה/.test(r.mk)) { const m = CUPRA.find(x => x[0].test(r.nm)); if (m) return {...r, name: m[1]}; } return r; };

/* the cylinders of an engine: the maker and the exact engine size say it for nearly all */
function cylinders(brands) { const by = new Map(); for (const b of brands) for (const x of brand(b)) if (x.c && x.z) { const m = by.get(x.c) || new Map(); by.set(x.c, m); m.set(x.z, (m.get(x.z) || 0) + x.n); }
  const out = new Map(); for (const [c, m] of by) { let v = 0, n = 0, t = 0; for (const [z, k] of m) { t += k; if (k > n) { n = k; v = z; } } if (t >= 20 && n / t >= .99) out.set(c, v); } return out; }

const ACCEL = JSON.parse(fs.readFileSync(HERE + "/specs/accel.json", "utf8"));
const reckon = (r, gross) => { const a = accel({hp: r.hp, gross, drive: r.drive, fuel: r.fuel, tech: r.tech, auto: r.auto, cc: r.cc, year: r.y, maker: r.raw, name: r.name}); return a < 3 ? 0 : a; };   // so quick a car lies outside what the reckoning was fitted on
const seconds = r => { const own = ACCEL[[r.cd, r.type, r.code, r.y].join("|")]; return own ? {a: own[0], am: 1} : {a: reckon(r, r.t), am: 0}; };

/* one version -> its figures. A commercial one takes only what cars of the very same version agree on, or a row by hand that is written for it: under one name there are vans of three lengths */
function figures(r, Z) {
  const own = r.type === "P", d = dutch(r), x = own ? null : extra(r), hand = x && x[4].T ? {l: x[5], w: x[6], h: x[7], b: x[8]} : {}, o = own ? final(r) : {}, at = f => hand[f] ? Math.round(hand[f] / 10) : d[f] && (own || d[f].k === 1) ? d[f].v : 0, ev = plugged(r) ? electric(r) : {r: 0, k: 0}, s = own ? seconds(r) : {a: 0, am: 0};
  const v = {l: own ? o.l : at("l"), w: own ? o.w : at("w"), h: own ? o.h : at("h"), b: own ? o.b : at("b"), e: at("e") && at("e") + 25, v: at("v"), z: elec(r) ? 0 : at("z") || Z.get(r.cc) || 0, r: ev.r, k: elec(r) ? Math.round(ev.k) / 10 : 0, ...s};   // a plug-in hybrid's consumption there is weighed with the kilometres it drives on petrol, so it is no consumption
  for (const [f, [lo, hi]] of Object.entries(LIMITS)) if (v[f] && !(v[f] >= lo && v[f] <= hi)) v[f] = 0;
  if (v.b && v.l && v.b > v.l * .8) v.b = v.l = 0;
  return v;
}

/* C: the catalogue's rows. io.rows(brand) and io.ranges(need) read the Dutch register. Returns [[row of C, figures], ...] */
export async function build(C, io, log = () => {}) {
  const by = new Map(), out = []; for (const r of C) if (r.type === "P" || r.type === "M") (by.get(r.mk) || by.set(r.mk, []).get(r.mk)).push(named(r));
  const share = new Map(); for (const mk of by.keys()) for (const b of MERK[mk] || []) share.set(b, (share.get(b) || 0) + 1);
  const held = new Map(); USED.de.clear(); USED.en.clear();
  for (const [mk, L] of [...by].sort((a, b) => b[1].length - a[1].length)) {
    forget(); forgetSizes(); const B = MERK[mk] || [];
    for (const b of B) { const rows = held.get(b) || await io.rows(b); if (share.get(b) > 1) held.set(b, rows); setBrand(b, rows); }
    const live = L.filter(r => r.n > 0 && r.type === "P"); learn(live.length ? live : L); learnCodes(live, r => { const a = dutch(r).b; return a ? a.v : 0; }); learnSizes(live);
    const need = wanted(live); setRanges(need.length ? await io.ranges(need) : []);
    const Z = cylinders(B); let n = 0; for (const r of L) { const v = figures(r, Z); if (FIELDS.some(f => f !== "am" && v[f])) { out.push([r, v]); n++; } }
    log(`${mk}: ${n} of ${L.length} versions, ${need.reduce((s, x) => s + x[1].length, 0)} asked for a range`);
  }
  const w = weigh(out, reckon); log(`total weights: ${w.known + w.more} cars whose total is an empty weight (${w.known} by the car's own weight, ${w.more} by the estimate, fitted on ${w.on} versions; of the known ones it finds ${w.found}, and of ${w.sound} sound ones it takes ${w.wrong}); 0-100 reckoned again for ${w.again}`);
  return out;
}

/* the articles behind the figures of the build just made: for the sizes, those of the makers' published sizes; for 0-100, all those accel.json was read from */
export const sources = () => { const by = S => [...S].sort((a, b) => a.localeCompare(b, "en")); return {de: by(USED.de), en: by(USED.en), accel: by(JSON.parse(fs.readFileSync(HERE + "/specs/accel-sources.json", "utf8")))}; };

/* the files, one a maker code; a maker without a figure has an empty one, so the page never asks for a file that is not there */
export function pack(R, day, C) {
  const by = new Map(); for (const r of C) by.set(r.cd, []); for (const [r, v] of R) by.get(r.cd).push([r, v]); const files = {};
  for (const [cd, L] of by) {
    L.sort((a, b) => a[0].type.localeCompare(b[0].type) || a[0].code - b[0].code || a[0].y - b[0].y); const rows = [], at = new Map(), m = {};
    for (const [r, v] of L) { const a = JSON.stringify(FIELDS.map(f => v[f] || 0)); let i = at.get(a); if (i === undefined) { at.set(a, i = rows.length); rows.push(a); } (m[r.type + r.code] ||= {})[r.y] = i; }
    files[cd] = {body: `"f":${JSON.stringify(FIELDS)},"rows":[\n${rows.join(",\n")}\n],"m":{\n${Object.entries(m).map(([k, v]) => JSON.stringify(k) + ":" + JSON.stringify(v)).join(",\n")}\n}}\n`, day};
  }
  return files;
}
const text = f => `{"d":"${f.day}",${f.body}`, bodyOf = t => t.replace(/^\{"d":"[^"]*",/, "");
/* writes them. One whose figures did not change keeps its day, so nothing is written over and over */
export function store(files, OLD, OUT) { fs.mkdirSync(OUT, {recursive: true}); let same = 0, bytes = 0;
  for (const [cd, f] of Object.entries(files)) { const p = `${OLD}/${cd}.json`, was = fs.existsSync(p) ? fs.readFileSync(p, "utf8") : "", t = was && bodyOf(was) === f.body ? (same++, was) : text(f); JSON.parse(t); bytes += t.length; fs.writeFileSync(`${OUT}/${cd}.json`, t); }
  return {same, bytes}; }
export const lookup = (file, type, code, y) => { const m = file && file.m[type + code], i = m && m[y]; return i === undefined ? null : Object.fromEntries(file.f.map((f, k) => [f, file.rows[i][k]])); };

/* how many of the private cars on the road have each figure, in percent; the range out of the cars that have a plug, the consumption out of the electric ones */
export function cover(C, get) { const n = {}, t = {}; for (const r of C) if (r.type === "P" && r.n) { const v = get(r) || {}; for (const f of FIELDS) { if (f === "am" || f === "u") continue; if (f === "r" ? !plugged(r) : f === "k" && !elec(r)) continue; if (f === "z" && elec(r)) continue; t[f] = (t[f] || 0) + r.n; if (v[f]) n[f] = (n[f] || 0) + r.n; } } return Object.fromEntries(Object.keys(t).map(f => [f, Math.round(1000 * (n[f] || 0) / t[f]) / 10])); }

/* one version's code (B351A, 1Z32DD) is one generation, so its wheelbase stays the same over its years. Where it jumps, a car has the size of the generation before or after: the share of the cars on the smaller side, in percent */
export function jumps(C, get) { const by = new Map(); let all = 0, bad = 0; for (const r of C) if (r.type === "P" && r.n) { all += r.n; const v = r.nm && get(r); if (v && v.b) { const k = [r.cd, r.name, r.nm, r.body].join("|"), m = by.get(k) || by.set(k, new Map()).get(k); m.set(v.b, (m.get(v.b) || 0) + r.n); } }
  for (const m of by.values()) { const K = []; for (const [b, n] of [...m].sort((p, q) => p[0] - q[0])) { const c = K.at(-1); if (c && b - c.hi <= 1) { c.hi = b; c.n += n; } else K.push({lo: b, hi: b, n}); } if (K.length > 1 && K.at(-1).lo - K[0].hi > 2) bad += K.reduce((s, c) => s + c.n, 0) - Math.max(...K.map(c => c.n)); }
  return Math.round(10000 * bad / (all || 1)) / 100; }

/* against the published files: no figure may lose much of its cover, and few cars may change theirs. The first time, the cover has to be what was found when this was written */
const FIRST = {l: 95, w: 95, h: 92, b: 95, e: 65, v: 55, z: 75, r: 55, k: 60, a: 92}, SAME = {l: 2, w: 2, h: 3, b: 2, e: 30, v: 5, z: 0, r: 25, k: 1.5, a: .6}, LIGHT = 3, JUMP = .15, LOST = 300;   // LIGHT: 1.7 now. JUMP: it was .28 before the generations were told apart by their codes, and .03 after
export function gate(C, now, old) {
  const c = cover(C, now), bad = [], jump = jumps(C, now); if (jump > JUMP) bad.push(`b: ${jump}% of the cars have a code whose wheelbase jumps between its years, at most ${JUMP}% expected: a new generation is mixed with the old one`);
  const light = emptied(C, now); if (light > LIGHT) bad.push(`u: the total weight of ${light}% of the cars is held to be an empty one, at most ${LIGHT}% expected`);
  if (!old) { for (const f in FIRST) if (c[f] < FIRST[f]) bad.push(`${f}: ${c[f]}% of the cars, at least ${FIRST[f]}% expected`); return {cover: c, jump, light, bad}; }
  const was = cover(C, old), moved = {}, both = {}; for (const r of C) if (r.type === "P" && r.n) { const a = now(r), b = old(r); if (!a || !b) continue; for (const f in SAME) if (a[f] && b[f]) { both[f] = (both[f] || 0) + r.n; if (Math.abs(a[f] - b[f]) > SAME[f] + 1e-9) moved[f] = (moved[f] || 0) + r.n; } }
  for (const f in SAME) { if (c[f] < was[f] - 3) bad.push(`${f}: ${was[f]}% of the cars fell to ${c[f]}%`); const p = 100 * (moved[f] || 0) / (both[f] || 1); if (p > 3) bad.push(`${f}: changed for ${p.toFixed(1)}% of the cars`); }
  // a maker whose sizes went, all together: 6,000 cars of KGM are too few for the lines above. It happened on 28.12.2026, when the page began to call that maker by another name
  const held = new Map(); for (const r of C) if (r.type === "P" && r.n) { const a = now(r), b = old(r); if (b && b.l) { const m = held.get(r.cd) || held.set(r.cd, [r.mk, 0, 0]).get(r.cd); m[1] += r.n; if (a && a.l) m[2] += r.n; } }
  for (const [cd, [mk, had, has]] of held) if (had >= LOST && has < had / 2) bad.push(`${mk} (${cd}): ${had} cars had a length and ${has} of them still do. If the page calls the maker by a new name (makeOf), MERK in match.mjs and TITLE in published.mjs need it too`);
  return {cover: c, jump, light, was, moved, bad};
}

const readDir = dir => { const F = {}; if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (/^\d+\.json$/.test(f)) F[f.slice(0, -5)] = JSON.parse(fs.readFileSync(`${dir}/${f}`, "utf8")); return F; };
const getter = F => r => lookup(F[r.cd], r.type, r.code, r.y);

async function main(dir) {
  const t0 = Date.now(), C = readCatalogue(dir), day = new Date().toISOString().slice(0, 10), OUT = "out/specs", OLD = "specs"; if (C.length < 80000) throw new Error(`the catalogue holds ${C.length} rows: too few`);
  const R = await build(C, {rows: rdw.brandRows, ranges: rdw.ranges}, s => console.log(Math.round((Date.now() - t0) / 1000) + "s", s)), files = pack(R, day, C);
  fs.rmSync(OUT, {recursive: true, force: true}); const {same, bytes} = store(files, OLD, OUT);
  const old = readDir(OLD), g = gate(C, getter(readDir(OUT)), Object.keys(old).length ? getter(old) : null), cars = C.reduce((s, r) => s + (r.type === "P" ? r.n : 0), 0);
  fs.writeFileSync(`${OUT}/meta.json`, JSON.stringify({d: day, makers: Object.keys(files).length, cars, cover: g.cover}) + "\n");
  const src = sources(); fs.writeFileSync(`${OUT}/sources.json`, JSON.stringify(src, null, 0).replace(/","/g, '",\n"') + "\n"); fs.mkdirSync("out/sources", {recursive: true}); fs.writeFileSync("out/sources/index.html", page(fs.readFileSync("terms/index.html", "utf8"), src));
  console.log(`sources: ${src.de.length} German and ${src.en.length} English articles for the sizes, ${src.accel.length} for 0-100`);
  console.log(`${Object.keys(files).length} files (${same} unchanged), ${Math.round(bytes / 1024)} KB, ${R.length} versions, ${rdw.asked.requests} requests, ${Math.round((Date.now() - t0) / 1000)}s`);
  console.log("cover, % of the private cars:", Object.entries(g.cover).map(x => x.join(" ")).join(", ")); console.log(`a code whose wheelbase jumps: ${g.jump}% of the cars; a total weight that is an empty one: ${g.light}%`); if (g.moved) console.log("cars whose figure changed:", Object.entries(g.moved).map(x => x.join(" ")).join(", ") || "none");
  if (g.bad.length) { console.log("CHECK:\n  " + g.bad.join("\n  ")); if (process.env.SKIP_GATE !== "1") { console.log("nothing is published. Read the lines above; SKIP_GATE=1 publishes anyway"); process.exitCode = 1; } }
}
if (process.argv[1] && import.meta.url === new URL("file://" + path.resolve(process.argv[1])).href) { const a = process.argv[2]; if (!a) { console.log("usage: specs.mjs <catalogue dir> | --selftest"); process.exit(2); } (a === "--selftest" ? import("./specs/selftest.mjs") : main(a)).catch(e => { console.error(e); process.exit(1); }); }   // not awaited: the test imports this file
