// The table at the end of worker.js: how much a mail reads like somebody's own matter (their details, their car shown, a claim, a lawyer) and not like
// a question about a car. Learned from samples.json: made-up mails, no real person, plate, phone or address in them.
//   node worker/mail/learn.mjs         learns from all of them and writes the table into worker.js
//   node worker/mail/learn.mjs --try   says how well it does on mails it did not learn from (five parts, each left out once); writes nothing
// A mail that was sorted wrong: put the like of it in samples.json, in other words than the real one, and run this again.
// The method: logistic regression on the three-letter pieces that at least MIN mails hold, each mail scaled by how many it has, both sides weighing the same.
import fs from "node:fs";
import { createHash } from "node:crypto";
const here = f => new URL(f, import.meta.url), src = fs.readFileSync(here("./worker.js"), "utf8");
const { grams, clean, scale, ownMatter } = await import("data:text/javascript," + encodeURIComponent(src));
const raw = fs.readFileSync(here("./samples.json"), "utf8"), S = JSON.parse(raw);
const MIN = 3, L2 = 0.1, STEPS = 300, RATE = 8;
const text = m => clean((m.s + " " + m.b).replace(/\s+/g, " ").trim());
const all = ["privacy", "legal", "ordinary"].flatMap(k => S[k].map((m, i) => ({ k, i, t: text(m), g: [...grams(text(m))], y: k === "ordinary" ? 0 : 1 })));

function learn(list) {
  const seen = new Map(); for (const m of list) for (const g of m.g) seen.set(g, (seen.get(g) || 0) + 1);
  const keys = [...seen].filter(([, n]) => n >= MIN).map(([g]) => g).sort(), at = new Map(keys.map((g, i) => [g, i]));
  const x = list.map(m => { const c = m.g.map(g => at.get(g)).filter(i => i !== undefined); return { c, v: scale(c.length) }; });
  const n = list.length, one = list.filter(m => m.y).length, s = list.map(m => (m.y ? n / (2 * one) : n / (2 * (n - one))) / n);
  const w = new Float64Array(keys.length), vw = new Float64Array(keys.length), gw = new Float64Array(keys.length); let b = 0, vb = 0;
  for (let step = 0; step < STEPS; step++) {
    gw.fill(0); let gb = 0;
    x.forEach((r, j) => { let z = b; for (const i of r.c) z += w[i] * r.v; const d = (1 / (1 + Math.exp(-z)) - list[j].y) * s[j]; gb += d; for (const i of r.c) gw[i] += d * r.v; });
    for (let i = 0; i < w.length; i++) { vw[i] = 0.9 * vw[i] - RATE * (gw[i] + L2 * w[i] / n); w[i] += vw[i]; }
    vb = 0.9 * vb - RATE * gb; b += vb;
  }
  return { weight: new Map(keys.map((g, i) => [g, Math.round(w[i] * 10) / 10 + 0])), bias: Math.round(b * 100) / 100 };
}
const pct = (a, n) => `${a} of ${n}`;
if (process.argv.includes("--try")) {
  const p = new Map();
  for (let part = 0; part < 5; part++) { const m = learn(all.filter(x => x.i % 5 !== part)); for (const x of all.filter(x => x.i % 5 === part)) p.set(x, ownMatter(x.t, m.weight, m.bias)); }
  for (const line of [0.2, 0.25, 0.3, 0.35, 0.4, 0.5, 0.55, 0.6, 0.7]) console.log(`weight ${line} and up: ` + ["privacy", "legal", "ordinary"].map(k => { const l = all.filter(x => x.k === k); return k + " " + pct(l.filter(x => p.get(x) >= line).length, l.length); }).join(", "));
} else {
  const { weight, bias } = learn(all), by = new Map();
  for (const [g, w] of weight) by.set(w, (by.get(w) || "") + g);
  const rows = [...by].sort((a, b) => a[0] - b[0]).map(([w, s]) => `  "${w}": "${s}",`);
  const table = `const TABLE = { bias: ${bias}, of: "${createHash("sha256").update(raw).digest("hex").slice(0, 16)}",   // of: the samples it was learned from\n${rows.join("\n")}\n};`;
  const out = src.replace(/const TABLE = \{[\s\S]*?\};(?=\n\/\/ <<< own-table)/, () => table);
  if (out === src && !src.includes(table)) throw new Error("the table's place in worker.js was not found");
  fs.writeFileSync(here("./worker.js"), out);
  console.log(`${weight.size} pieces from ${all.length} mails, ${table.length} characters`);
}
