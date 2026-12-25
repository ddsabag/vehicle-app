// the official electric range and consumption of our electric and plug-in versions, out of the cars rdw.mjs read
import {near, byName, elec, brand, MERK} from "./match.mjs";
export const plugged = r => /חשמל/.test(r.fuel);
/* which cars of the Dutch register to ask about: those of the same version as ours, and for a version with none all the cars of the name with its engine */
export function wanted(C) {
  const need = new Map(), own = new Map(); for (const mk of new Set(C.map(r => r.mk))) for (const b of MERK[mk] || []) for (const x of brand(b)) own.set(x, b);
  for (const r of C) if (plugged(r)) { let N = near(r); if (!N.length) N = byName(r.mk, r.name).filter(x => Math.abs(x.y - r.y) <= 1 && (elec(r) ? !x.c && !x.z : Math.abs(x.c - r.cc) <= 3));
    for (const x of N) { const b = own.get(x), k = [x.m, x.c, x.t].join("|"), m = need.get(b) || new Map(); need.set(b, m); (m.get(k) || m.set(k, {m: x.m, c: x.c, t: x.t, y: new Set()}).get(k)).y.add(x.y); } }
  return [...need].map(([b, m]) => [b, [...m.values()].map(x => ({...x, y: [...x.y]}))]);
}
let IX = new Map(), OWN = new Map();
export function setRanges(R) { IX = new Map(); OWN = new Map(); for (const x of R) { const k = [x.b, x.m, x.c, x.t, x.y].join("|"); (IX.get(k) || IX.set(k, []).get(k)).push(x); } }
const brandOf = (mk, x) => { let b = OWN.get(x); if (!b) { b = (MERK[mk] || []).find(z => brand(z).includes(x)) || "-"; OWN.set(x, b); } return b; };
// the value most of the cars wear, and the share of the cars within `tol` of it
const common = (S, f, tol) => { const by = new Map(); let t = 0; for (const x of S) if (x[f]) { by.set(x[f], (by.get(x[f]) || 0) + x.n); t += x.n; } if (!t) return null; let v = 0, n = 0; for (const [a, b] of by) if (b > n) { v = a; n = b; } let near = 0; for (const [a, b] of by) if (Math.abs(a / v - 1) <= tol) near += b; return {v, share: near / t, n: t}; };
/* {r: km, k: Wh a km}, 0 = not known. From cars of the same version (name, gross weight, year), narrowed by the power, which both registers write for electric cars. A version with none
   there: cars of the name with the same power and nearly the same weight, a year around. A value counts when four fifths of the cars lie within 7% of it: two batteries under
   one name, weight and power give nothing */
export function electric(r) {
  const E = elec(r), ids = N => { const S = []; for (const x of N) for (const s of IX.get([brandOf(r.mk, x), x.m, x.c, x.t, x.y].join("|")) || []) if (E ? s.fuel === "E" : (/OVC/.test(s.cls) && !/NOVC/.test(s.cls)) || s.rx) S.push(s); return S; };
  const fits = s => s.kw && Math.abs(s.kw * 1.3596 / r.hp - 1) <= .03; let S = ids(near(r)), least = 2;
  if (S.length && E && r.hp) { const P = S.filter(fits); if (P.length) S = P; }
  if (!S.length && E && r.hp) { S = ids(byName(r.mk, r.name).filter(x => !x.c && !x.z && Math.abs(x.y - r.y) <= 1 && Math.abs(x.t - r.t) <= 40)).filter(fits); least = 8; }
  const one = f => { const m = common(S, f, .07); return m && m.share >= .8 && m.n >= least ? m.v : 0; };
  return {r: one(E ? "r" : "rx"), k: one(E ? "k" : "kx")};
}
