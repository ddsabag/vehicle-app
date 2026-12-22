// One-off (branch data/zombie-move, never merged): are the detector's files whole before they move? Counts only, never a plate.
//   node zombie-move-check.mjs DIR
import fs from "node:fs"; import path from "node:path"; import zlib from "node:zlib";
const D = process.argv[2], f = p => path.join(D, p); let bad = 0;
const ok = (c, m) => { console.log((c ? "ok    " : "WRONG ") + m); if (!c) bad++; };
const meta = JSON.parse(fs.readFileSync(f("meta.json"), "utf8"));
console.log("meta " + JSON.stringify(meta));
const ab = zlib.gunzipSync(fs.readFileSync(f("state/active.u32.gz"))), n = ab.length / 4;
let up = true, pos = true; const act = new Set();
for (let i = 0, last = 0; i < n; i++) { const p = ab.readUInt32LE(i * 4); if (p <= last) up = false; if (p <= 0) pos = false; last = p; act.add(p); }
ok(Number.isInteger(n) && n > 3e6 && n < 6e6, `active plates: ${n}`); ok(up && pos && act.size === n, "active: sorted, each plate once");
const gb = zlib.gunzipSync(fs.readFileSync(f("state/gone.bin.gz"))), g = gb.length / 7, via = {}, months = {}; let back = 0; const gs = new Set();
for (let i = 0; i < Math.floor(g); i++) { const p = gb.readUInt32LE(i * 7), m = gb.readUInt16LE(i * 7 + 4), v = String.fromCharCode(gb[i * 7 + 6]); via[v] = (via[v] || 0) + 1;
  const ym = Math.floor(m / 12) * 100 + m % 12 + 1; months[ym] = (months[ym] || 0) + 1; gs.add(p); if (act.has(p)) back++; }
ok(Number.isInteger(g) && g > 0 && gs.size === g, `plates that left: ${g}, each once`);
ok(Object.keys(via).every(v => "cin".includes(v)), "where they went: " + JSON.stringify(via));
ok(Object.keys(months).every(m => +m >= meta.first && +m <= meta.last), "when: " + JSON.stringify(months));
ok(back === 0, `of them on the active list too: ${back}`);
const files = fs.readdirSync(f("z")), fl = {}; let lines = 0, form = 0, shard = 0; const fs1 = new Set();
for (const x of files) for (const l of fs.readFileSync(f("z/" + x), "utf8").split("\n")) if (l) { lines++; const m = /^(\d+)\|(\d+)\|(\d+)\|([cin])$/.exec(l); if (!m) { form++; continue; } fs1.add(m[1]); fl[m[4]] = (fl[m[4]] || 0) + 1; if (m[1].slice(-3).padStart(3, "0") + ".txt" !== x) shard++; }
ok(lines === meta.flagged && fs1.size === lines, `flagged: ${lines} in ${files.length} files, meta says ${meta.flagged}`); ok(!form && !shard, `lines out of form: ${form}, in the wrong file: ${shard}`);
ok(JSON.stringify(Object.entries(fl).sort()) === JSON.stringify(Object.entries(meta.via).sort()), "flagged by kind as in meta: " + JSON.stringify(fl));
console.log(bad ? `${bad} WRONG` : "all whole"); process.exit(bad ? 1 : 0);
