// one answer a field for one of our versions, out of the Dutch register and the makers' published sizes
import {answer, elec, MERK, byName, near, limit, bodyOk} from "./match.mjs"; import {published, gens, gen1, coded} from "./published.mjs"; import {extra} from "./extra.mjs";
const memo = new Map(); export const forgetSizes = () => memo.clear();
// the years a Dutch car may be first registered in and still be of the generation our version belongs to
const span = r => { const G = gen1(r, 0).G; return G.length ? [Math.min(...G.map(x => x.a)), Math.max(...G.map(x => x.b === 9999 ? 9999 : x.b + 1))] : null; };
export const dutch = r => { if (!MERK[r.mk] || !byName(r.mk, r.name).length) return {}; const L = span(r), k = [r.mk, r.name, elec(r) ? "E" : r.cc, r.t, r.body, r.y, r.q, r.s, L].join("|"); let m = memo.get(k);
  if (!m) { memo.set(k, m = limit(() => { const m = answer(r), N = near(r), W = byName(r.mk, r.name).filter(x => bodyOk(r.body, x) && Math.abs(x.y - r.y) <= 4 && (!L || (x.y >= L[0] && x.y <= L[1]))); m.n = {}; m.s = {}; m.n1 = {}; const Y = N.filter(x => x.y >= r.y && x.y <= r.y + 1 && bodyOk(r.body, x));
      for (const f of ["l", "w", "h", "b"]) if (m[f]) { let a = 0, t = 0; for (const x of W) if (x[f]) { t += x.n; if (Math.abs(x[f] - m[f].v) <= 2) a += x.n; } m.n[f] = a; m.s[f] = t ? a / t : 0; m.n1[f] = m[f].k === 1 ? Y.reduce((s, x) => s + (x[f] && Math.abs(x[f] - m[f].v) <= 1 ? x.n : 0), 0) : 0; } return m; }, L)); } return m; };
const OFF = 3, sure = (d, f) => d.n[f] >= 30 && d.s[f] >= .7;
export function final(r) { const d = dutch(r), x = extra(r), p = published(r, d.b ? d.b.v : 0), out = {why: {}}; const E = x ? {l: x[5] / 10, w: x[6] / 10, h: x[7] / 10, b: x[8] / 10} : {};
  const P = p.bad ? published(r, 0) : p; // the Dutch wheelbase fits no generation of these years
  for (const f of ["l", "w", "h", "b"]) { const a = d[f], e = E[f] || 0, w = P[f]; let v = 0, k = "";
    // two makers whose entries there are the ends of a range and not the car: Mercedes the longest a version may be (a C 180 of 476 cm, 469 in the maker's own papers), Audi's big ones the lowest the air suspension goes
    if (a && w && w.v && !e && ((f === "l" && /מרצדס/.test(r.mk) && a.v - w.v > OFF && a.v - w.v <= 10) || (f === "h" && /אאודי/.test(r.mk) && /^S?Q[78]/.test(r.name) && w.v - a.v > OFF && w.v - a.v <= 9))) { out[f] = w.v; out.why[f] = "P:"; continue; }
    const off = !a || !w ? null : w.v ? Math.abs(a.v - w.v) : a.v >= w.lo - 1 && a.v <= w.hi + 1 ? 0 : Math.min(Math.abs(a.v - w.lo), Math.abs(a.v - w.hi));
    if (a && d.n1[f] >= 20 && !(off > OFF && w.v && coded(r)) && !(e && (x[4].c || x[4].w) && Math.abs(a.v - e) > OFF)) { v = a.v; k = e ? (Math.abs(a.v - e) <= OFF ? "D=E" : "D!E") : off === null ? "D1" : off <= OFF ? "D=P" : "D!P"; } // 20 cars or more of the very same version, first on the road in the same year or the next
    else if (e) { v = a && a.k <= 2 && Math.abs(a.v - e) <= OFF ? a.v : Math.round(e); k = !a ? "E" : Math.abs(a.v - e) <= OFF ? "D=E" : "E!D"; }
    else if (a) { if (off === null) { v = a.k <= 2 || f === "b" || sure(d, f) ? a.v : 0; k = "D" + a.k; }
      else if (off <= OFF) { v = a.v; k = "D=P"; }
      else if (sure(d, f) && !(w.v && (coded(r) || a.k >= 4))) { v = a.v; k = "D!P"; } // not when the version's code says which generation it is, nor when only cars near it in name and year say so
      else if (w.v) { v = w.v; k = "P!D" + a.k; }
      else k = "X" + a.k; }
    else if (w && w.v) { v = w.v; k = "P"; }
    out[f] = v; out.why[f] = k; }
  return out; }
