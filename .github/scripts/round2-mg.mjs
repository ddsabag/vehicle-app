// Side branch only. Round 2, 27.12.2026: the page of MG counts the struck-off cars by the maker's code, and a second count by the maker's name found 78 fewer. Which rows are they:
// every row of the three registers of struck-off vehicles under MG's code, by the maker's name, the model and the model year. Counts only, never a plate.
const U = "https://data.gov.il/api/3/action/datastore_search", wait = ms => new Promise(r => setTimeout(r, ms)), say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer"); }
const GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"}, CODES = (process.env.CODES || "443").split(",");
for (const [reg, id] of Object.entries(GONE)) for (const code of CODES) for (const form of reg === "2016 on" ? [Number(code)] : [code, code.padStart(4, "0")]) {
  let n = 0; const by = {};
  for (;;) { const r = (await call({resource_id: id, limit: "10000", offset: String(n), sort: "_id", fields: "tozeret_nm,kinuy_mishari,shnat_yitzur,sug_rechev_nm", filters: JSON.stringify({tozeret_cd: form})})).records; for (const x of r) { const y = Number(x.shnat_yitzur) || 0, k = [String(x.tozeret_nm ?? "").trim(), y >= 2000 ? "from 2000 on" : "before", String(x.sug_rechev_nm ?? "").trim()].join(" | "); const o = by[k] ||= {n: 0, names: {}, years: {}}; o.n++; const m = String(x.kinuy_mishari ?? "").trim() || "(no name)"; o.names[m] = (o.names[m] || 0) + 1; o.years[y] = (o.years[y] || 0) + 1; } n += r.length; if (r.length < 10000) break; }
  say(reg, "code", JSON.stringify(form), "rows", n);
  for (const [k, o] of Object.entries(by).sort((a, b) => b[1].n - a[1].n).slice(0, 14)) say("  ", k, o.n, "| models", Object.entries(o.names).sort((a, b) => b[1] - a[1]).slice(0, 6).map(e => e.join(" ")).join(", "), "| years", Object.entries(o.years).slice(0, 8).map(e => e.join(":")).join(" "));
}
