// The total weight that is really an empty one. For some versions the ministry's list holds the car's empty weight in the total's place (a Mazda 3 of 2011: 1,277 kg), and a page that says
// "total weight allowed 1,301 kg" of it is wrong, as is a 0-100 reckoned from it (about a second too quick). Two ways to find them, 25.12.2026:
//   the Dutch register gives the weight ready to drive (e): a total has to leave room for the people. No sound one of a car with four seats or more is under e + 300 (the small Leapmotor), and the
//   empty ones end at e + 252 (Mondeo, 1,718 kg), so the line is e + 280. A two-seater's sound ones begin at e + 190 (Corvette) and its empty ones end at e + 75: e + 110. 41,331 cars
//   it does not: the weight is estimated from what it follows, the size, engine, power, drive and year, by least squares over the versions whose two weights are known and sound (39,477 versions
//   of 3.02 million cars; half are within 3.5%, the spread is 5.3%). A total under the estimate and 150 kg is held to be an empty one. Tried on the known ones: it finds 99.2% of the empty and
//   takes 24 cars of 3 million for empty that are not. 29,000 cars more. Not for two-seaters, whose weight does not follow their size (a Corvette)
// The page gets the line itself: u, the least a total weight of this version can be, wherever it is not e + 280.
import {elec} from "./match.mjs";
export const ROOM = 280, TWO = 110, GUESS = 150, LOAD = 1.28, FEW = 500;   // LOAD: what stands for the missing total in the reckoning of 0-100, times the weight ready to drive: all 12,079 cars that can be tried are within a second of the maker's figure

export const facts = (r, v) => { if (!v.l || !v.w || !v.h || !v.b || !r.y) return null; const cc = r.cc > 300 ? r.cc : 0, t = (r.y - 2010) / 10;
  return [Math.log(v.l), Math.log(v.w), Math.log(v.h), Math.log(v.b), cc ? Math.log(cc) : 0, cc ? 0 : 1, elec(r) ? 1 : 0, /\//.test(r.fuel) ? 1 : 0, /דיזל|סולר/.test(r.fuel) ? 1 : 0, /4X4|AWD/i.test(r.drive) ? 1 : 0, t, t * t, Math.log(Math.max(r.hp, 40))]; };

/* weighted least squares about the mean. A fact that all the versions share says nothing and gets no weight */
export function fit(L) { const k = L[0][0].length, n = L.reduce((s, x) => s + x[2], 0), mean = f => L.reduce((s, x) => s + x[2] * f(x), 0) / n, mx = Array.from({length: k}, (_, j) => mean(x => x[0][j])), my = mean(x => x[1]);
  const M = Array.from({length: k}, () => Array(k + 1).fill(0)); for (const [x, y, w] of L) { const d = x.map((q, j) => q - mx[j]); for (let i = 0; i < k; i++) { const e = w * d[i]; for (let j = 0; j < k; j++) M[i][j] += e * d[j]; M[i][k] += e * (y - my); } }
  const size = M.map((r, i) => r[i]), b = Array(k).fill(0), at = []; let row = 0;
  for (let c = 0; c < k; c++) { let p = row; for (let i = row; i < k; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i; if (Math.abs(M[p][c]) <= 1e-9 * size[c] || !size[c]) continue; [M[row], M[p]] = [M[p], M[row]];
    for (let i = 0; i < k; i++) if (i !== row) { const f = M[i][c] / M[row][c]; if (f) for (let j = c; j <= k; j++) M[i][j] -= f * M[row][j]; } at.push([c, row]); if (++row === k) break; }
  for (const [c, r] of at) b[c] = M[r][k] / M[r][c];
  return x => Math.exp(my + x.reduce((s, q, j) => s + b[j] * (q - mx[j]), 0)); }

export const least = v => v.u || (v.e ? v.e + ROOM : 0), bare = (r, v) => r.t > 0 && r.t < least(v);   // the same line as specWeight's in index.html

/* gives the private versions their u, and those whose total is an empty one a new reckoned 0-100; a two-seater gets none then, because the reckoning is a second or more too slow for the light ones
   (MR2, MX-5: 520 cars). out: [[row of the catalogue, figures], ...], again(row, total weight) -> seconds */
export function weigh(out, again) {
  const own = out.filter(([r]) => r.type === "P"), two = r => r.s === 2, L = []; for (const [r, v] of own) { v.u = v.e && two(r) ? v.e + TWO : 0; const x = v.e && r.n > 0 && !two(r) && r.t > 0 && !bare(r, v) && facts(r, v); if (x) L.push([x, Math.log(v.e), r.n]); }
  const guess = L.length >= FEW ? fit(L) : null, S = {on: L.length, known: 0, found: 0, sound: 0, wrong: 0, more: 0, again: 0};
  for (const [r, v] of own) { const x = guess && !two(r) && facts(r, v), est = x ? guess(x) : 0; if (!v.e && est) v.u = Math.round((est + GUESS) / 10) * 10;
    if (v.e && r.t > 0) { const b = bare(r, v), g = est && r.t < est + GUESS; S[b ? "known" : "sound"] += r.n; if (g) S[b ? "found" : "wrong"] += r.n; }
    if (!bare(r, v)) continue; if (!v.e) S.more += r.n; if (!v.am) { const a = two(r) ? 0 : again(r, LOAD * (v.e || est)); if (a !== v.a) { v.a = a; S.again += r.n; } } }
  return S;
}

/* the share of the private cars whose total weight is held to be an empty one, in percent: 1.7 when this was written */
export function emptied(C, get) { let all = 0, bad = 0; for (const r of C) if (r.type === "P" && r.n && r.t > 0) { const v = get(r); all += r.n; if (v && bare(r, v)) bad += r.n; } return Math.round(1000 * bad / (all || 1)) / 10; }
