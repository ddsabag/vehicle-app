// Side branch only. Round 2, 28.12.2026: what the quarterly article on new models would hold, for a closed quarter and for the months of the running one that are in the register.
// Importers are counted and never named: some of them are private people. New cars by the register's names and type codes, trims and list prices only.
import fs from "node:fs";
const f = ".github/scripts/new-models.mjs", part = ".github/scripts/new-models-part.mjs", t = fs.readFileSync(f, "utf8"), line = "if (latest < Number(qm[2])) return { Y, Q, closed: false, latest };";
if (t.split(line).length !== 2) throw new Error("the line of a quarter that is not closed moved");
fs.writeFileSync(part, t.replace(line, ""));
const {newModels} = await import("./new-models-part.mjs"), say = (...a) => console.log("SCRIPT", ...a), out = {};
for (const q of ["2026Q3", "2026Q4"]) {
  const r = await newModels(q); for (const m of r.models) { m.importers = m.importers.length; m.codes = Object.fromEntries(Object.entries(m.codes).map(([c, mo]) => [c, r.months.reduce((t, k) => t + (mo[k] || 0), 0)]).filter(x => x[1])); delete m.months; for (const x of m.trims) if (x.lo === Infinity) x.lo = null; }
  out[q] = r; say(q, "latest month", r.latest, "before", JSON.stringify(r.prev)); for (const m of r.models) say(" ", m.brand, "|", m.name, "|", m.first, m.units, m.versionOf ? "version of " + m.versionOf : "NEW", "| importers", m.importers, "|", m.trims.map(x => `${x.name} ${x.drive} ${x.hp} ${x.lo ?? "-"}-${x.hi}`).join(" ; "));
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/new-models.json", JSON.stringify(out));
