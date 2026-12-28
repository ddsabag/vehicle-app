// one answer a field for one of our versions, out of the Dutch register and the makers' published sizes
import {answer, elec, MERK, byName, near, limit, bodyOk} from "./match.mjs"; import {published, gens, gen1, coded, keyOf, own, apart, strangers, series} from "./published.mjs"; import {extra} from "./extra.mjs";
const memo = new Map(); export const forgetSizes = () => memo.clear();
// the years a Dutch car may be first registered in and still be of the generation our version belongs to
export const span = r => { const G = gen1(r, 0).G; return G.length ? [Math.min(...G.map(x => x.a)), Math.max(...G.map(x => x.b === 9999 ? 9999 : x.b + 1)), apart(r, known(r))] : null; };
// the wheelbases, lengths and widths seen there in the years when none of the other generations was sold
const lone = r => { const O = own(r), S = {b: new Set(), l: new Set(), w: new Set()}, k = O && ["lone", r.mk, r.name, r.body, O.map(g => g.title + g.m)].join("|"); if (!O) return S; if (memo.has(k)) return memo.get(k); memo.set(k, S); const R = strangers(r), free = y => O.some(g => y >= g.a && y <= g.b) && !R.some(g => y >= g.a - 1 && y <= g.b + 2);
  for (const f of ["b", "l", "w"]) { const by = new Map(); let t = 0; for (const x of byName(r.mk, r.name)) if (x[f] && free(x.y) && bodyOk(r.body, x)) { t += x.n; by.set(x[f], (by.get(x[f]) || 0) + x.n); } for (const [v, n] of by) if (n >= 5 && n >= .05 * t) for (const d of [-1, 0, 1]) S[f].add(v + d); } return S; };
// and those of the hand row: the tables may have the hatchback only, and the saloon 12 cm longer is no other generation (Mazda 3, BL)
const known = r => { const S = lone(r), x = extra(r); if (!x) return S; const T = {b: new Set(S.b), l: new Set(S.l), w: new Set(S.w)}; for (const [f, v] of [["l", x[5]], ["w", x[6]], ["b", x[8]]]) if (v) for (const d of [-1, 0, 1]) T[f].add(Math.round(v / 10) + d); return T; };
export const dutch = r => { if (!MERK[r.mk] || !byName(r.mk, r.name).length) return {}; const L = span(r), k = [r.mk, r.name, r.type === "M", elec(r) ? "E" : r.cc, r.t, r.body, r.y, r.q, r.s, L && L.slice(0, 2), L && L[2] ? [own(r).map(g => g.title + g.m), (extra(r) || []).slice(5, 9)] : ""].join("|"); let m = memo.get(k);
  if (!m) { memo.set(k, m = limit(() => { const m = answer(r), N = near(r), W = byName(r.mk, r.name).filter(x => bodyOk(r.body, x) && Math.abs(x.y - r.y) <= 4 && (!L || (x.y >= L[0] && x.y <= L[1] && !(L[2] && L[2](x))))); m.n = {}; m.s = {}; m.n1 = {}; const Y = N.filter(x => x.y >= r.y && x.y <= r.y + 1 && bodyOk(r.body, x));
      for (const f of ["l", "w", "h", "b"]) if (m[f]) { let a = 0, t = 0; for (const x of W) if (x[f]) { t += x.n; if (Math.abs(x[f] - m[f].v) <= 2) a += x.n; } m.n[f] = a; m.s[f] = t ? a / t : 0; m.n1[f] = m[f].k === 1 ? Y.reduce((s, x) => s + (x[f] && Math.abs(x[f] - m[f].v) <= 1 ? x.n : 0), 0) : 0; } return m; }, L)); } return m; };
const OFF = 3, sure = (d, f) => d.n[f] >= 30 && d.s[f] >= .7;
// what the register says of the same version code in the other years it was sold in: a code stays with its generation, so where a year has cars of the old and of the new one, the other years tell which size is this code's
let CODE = new Map(); export function learnSizes(C) { CODE = new Map(); for (const r of C) if (r.nm) { const k = keyOf(r) + "|" + r.body; (CODE.get(k) || CODE.set(k, []).get(k)).push(r); } }
export function others(r, f) { const seen = new Set(), by = new Map(); let t = 0; for (const z of r.nm && CODE.get(keyOf(r) + "|" + r.body) || []) { const a = z.y !== r.y && dutch(z), k = a && a[f] && a[f].k === 1 && z.y + "|" + a[f].v; if (!k || seen.has(k) || !a.n1[f]) continue; seen.add(k); const n = Math.min(50, a.n1[f]); t += n; by.set(a[f].v, (by.get(a[f].v) || 0) + n); }
  if (t < 20) return 0; const [v] = [...by].sort((p, q) => q[1] - p[1])[0]; let n = 0; for (const [x, m] of by) if (Math.abs(x - v) <= 2) n += m; return n >= .7 * t ? v : 0; }
/* the articles whose figures judged a version of ours or were given to it: the page sources/ names every one of them, as their licence asks */
export const USED = {de: new Set(), en: new Set()}; const GERMAN = new Set(["Chevrolet Blazer (2018)", "Chevrolet Trailblazer", "Mercedes-Benz W 176", "Opel Astra J", "VW T-Cross"]);   // rows of extra.mjs read in the German Wikipedia
// what the maker writes of a plain version of a Mercedes series, out of a row that holds the AMG ones as well
const base = (r, f, w) => { const amg = /(45|55|63|65)(\D|$)|GL[ES] ?53/.test(r.name); return f === "w" ? (amg ? 0 : Math.round(w.lo)) : f === "h" ? w.v || Math.round(w.hi) : w.v || (/^קופה|^קבריו/.test(r.body) && !amg ? Math.round(w.lo) : 0); };
function one(r) { const d = dutch(r), known = coded(r), clean = known && !!apart(r), x = extra(r), p = published(r, d.b ? d.b.v : 0), out = {why: {}}; const E = x ? {l: x[5] / 10, w: x[6] / 10, h: x[7] / 10, b: x[8] / 10} : {};
  const P = p.bad ? published(r, 0) : p; // the Dutch wheelbase fits no generation of these years
  for (const g of P.G || []) USED.de.add(g.title); if (x) USED[GERMAN.has(x[9]) ? "de" : "en"].add(x[9]);
  for (const f of ["l", "w", "h", "b"]) { const a = d[f], e = E[f] || 0, w = P[f]; let v = 0, k = "";
    // two makers whose entries there are the ends of a range and not the car: Mercedes the longest, widest and highest a version of the series may be (a C 180 of 476 by 184 cm, 469 by 181 in the maker's own papers;
    // the wide ones are the AMG 45 and 63), Audi's big ones the lowest the air suspension goes
    const m = w && !e && f !== "b" && /מרצדס|דיימלר/.test(r.mk) && (P.G || []).every(g => /^Mercedes/.test(g.title)) && (series(r) || (P.G || []).length === 1) ? base(r, f, w) : 0;
    if (m && (a ? a.v - m > (f === "w" ? 1 : OFF) && a.v - m <= 10 : f !== "h")) { out[f] = m; out.why[f] = "P:"; continue; }
    if (a && w && w.v && !e && f === "h" && /אאודי/.test(r.mk) && /^S?Q[378]/.test(r.name) && w.v - a.v > OFF && w.v - a.v <= 9) { out[f] = w.v; out.why[f] = "P:"; continue; }
    const off = !a || !w ? null : w.v ? Math.abs(a.v - w.v) : a.v >= w.lo - 1 && a.v <= w.hi + 1 ? 0 : Math.min(Math.abs(a.v - w.lo), Math.abs(a.v - w.hi));
    if (a && d.n1[f] >= 20 && !(off > OFF && w.v && known && !clean) && !(e && (x[4].c || x[4].w) && !x[4].s && Math.abs(a.v - e) > OFF)) { v = a.v; k = e ? (Math.abs(a.v - e) <= OFF ? "D=E" : "D!E") : off === null ? "D1" : off <= OFF ? "D=P" : "D!P"; } // 20 cars or more of the very same version, first on the road in the same year or the next
    else if (e) { v = a && a.k <= 2 && Math.abs(a.v - e) <= OFF ? a.v : Math.round(e); k = !a ? "E" : Math.abs(a.v - e) <= OFF ? "D=E" : "E!D"; }
    else if (a) { if (off === null) { v = a.k <= 2 || f === "b" || sure(d, f) ? a.v : 0; k = "D" + a.k; }
      else if (off <= OFF) { v = a.v; k = "D=P"; }
      else if (w.v && Math.abs(others(r, f) - a.v) <= OFF) { v = a.v; k = "D!C"; } // the same code has this size in its other years too
      else if (sure(d, f) && !(w.v && ((known && !(clean && a.k <= 2)) || a.k >= 4))) { v = a.v; k = "D!P"; } // not when the version's code says which generation it is, nor when only cars near it in name and year say so
      else if (w.v) { v = w.v; k = "P!D" + a.k; }
      else k = "X" + a.k; }
    else if (w && w.v) { v = w.v; k = "P"; }
    out[f] = v; out.why[f] = k; }
  return out; }
/* a size this year's cars leave open (two generations of one year, a year the register there says nothing of) is the one the same code has in the nearest years, when those agree */
export function final(r) { const out = one(r), F = ["l", "w", "h", "b"].filter(f => !out[f]), L = F.length && r.nm && CODE.get(keyOf(r) + "|" + r.body) || []; if (L.length < 2) return out;
  const Z = L.filter(z => z !== r && Math.abs(z.y - r.y) <= 4).map(z => ({z, d: Math.abs(z.y - r.y), o: one(z)})).filter(x => !x.o.b || !out.b || Math.abs(x.o.b - out.b) <= 1);
  for (const f of F) { const W = Z.filter(x => x.o[f]), d = Math.min(...W.map(x => x.d)), N = W.filter(x => x.d === d).sort((p, q) => q.z.n - p.z.n), V = N.map(x => x.o[f]); if (V.length && Math.max(...V) - Math.min(...V) <= OFF) { out[f] = V[0]; out.why[f] = "C" + d; } }
  return out; }
