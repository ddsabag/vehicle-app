// How many of a model's cancelled numbers were taxi numbers (they end with 25 or 26)? A taxi that turns private gets a new number, so its old one
// may stand among the cars off the road although the car still drives. Counts only: no number is printed or kept. Light: about 60 filtered reads.
const API = "https://data.gov.il/api/3/action/datastore_search";
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const CANCEL = [["851ecab1-0622-4dbe-a6c7-f950cf82abf9", 0], ["4e6b9724-4c1e-43f0-909a-154d4cc4e046", 4], ["ec8cbc34-72e1-4b69-9c48-22821ba0bd6c", 4]];
const M = [["496", "C4 SPACETOURER"], ["771", "GRAND COUPE"], ["496", "C4 PICASSO"], ["771", "FLUENCE"], ["751", "CRUZE"], ["817", "C5 AIRCROSS"], ["739", "5008"], ["351", "SANDERO"], ["676", "OCTAVIA"], ["676", "SUPERB"], ["413", "COROLLA"], ["885", "PICANTO"], ["845", "I10"]];
async function call(p, tries = 6) {
  for (let i = 0; i < tries; i++) {
    try { const r = await fetch(API + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(90000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 3000 * (i + 1)));
  }
  throw new Error("no answer");
}
const taxi = n => /2[56]$/.test(String(n));
for (const [cd, name] of M) {
  const out = {};
  for (const [id, pad] of [[ACTIVE, 0], ...CANCEL]) {
    const key = id === ACTIVE ? "active" : "cancel", code = pad ? cd.padStart(pad, "0") : cd;
    let rows = [], off = 0;
    for (;;) {
      let r; try { r = await call({resource_id: id, limit: "30000", offset: String(off), sort: "_id", fields: "mispar_rechev,shnat_yitzur", filters: JSON.stringify({tozeret_cd: code, kinuy_mishari: name})}); } catch (e) { out.failed = (out.failed || "") + id.slice(0, 4) + " "; break; }
      rows.push(...r.records); if (r.records.length < 30000) break; off += 30000;
    }
    for (const x of rows) { const y = Number(x.shnat_yitzur), t = taxi(x.mispar_rechev), c = (out[y] ||= {active: 0, activeTaxi: 0, cancel: 0, cancelTaxi: 0}); c[key]++; if (t) c[key + "Taxi"]++; }
  }
  const ys = Object.keys(out).filter(k => /^\d{4}$/.test(k) && +k >= 2012), sum = f => ys.reduce((s, y) => s + out[y][f], 0);
  console.log(`${cd} ${name} (from 2012): active ${sum("active")}, taxi numbers ${sum("activeTaxi")} | cancelled ${sum("cancel")}, taxi numbers ${sum("cancelTaxi")} = ${(100 * sum("cancelTaxi") / Math.max(1, sum("cancel"))).toFixed(1)}%${out.failed ? " FAILED " + out.failed : ""}`);
  console.log("   by year, cancelled/taxi numbers among them: " + ys.map(y => `${y}:${out[y].cancel}/${out[y].cancelTaxi}`).join(" "));
}
