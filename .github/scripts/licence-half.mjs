// One-off (product thread, 28.12.2026): from which model year on is a private car's licence renewed for half a year and not for a year?
// Counts only, by model year and by the month the new period began. No plate, no row and no owner is read into the report or the log.
const API = "https://data.gov.il/api/3/action/datastore_search", ID = "053cea08-09bc-40ec-8f7a-156f0677aff3";
const read = async (year, offset) => {
  const u = new URL(API);
  for (const [k, v] of Object.entries({resource_id: ID, filters: JSON.stringify({shnat_yitzur: year}), fields: "shnat_yitzur,sug_degem,mivchan_acharon_dt,tokef_dt", limit: 2000, offset})) u.searchParams.set(k, v);
  for (let i = 0; i < 4; i++) { try { const r = await fetch(u, {headers: {"User-Agent": "luchit-check/1.0"}, signal: AbortSignal.timeout(60000)}); if (r.ok) return (await r.json()).result; } catch {} await new Promise(r => setTimeout(r, 4000 * (i + 1))); }
  return null;
};
const day = s => { const m = /^(\d{4})-(\d\d)-(\d\d)/.exec(String(s || "")); return m && new Date(Date.UTC(+m[1], m[2] - 1, +m[3])); };
const ym = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`, back = (d, n) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() - n, 1));
const T = {}, seen = {};
for (let y = 2004; y <= 2013; y++) {
  for (const part of [0, .45, .9]) {
    const first = seen[y] || 0, got = await read(y, Math.floor(first * part));
    if (!got) { console.log("no answer for", y, part); continue; }
    seen[y] = got.total;
    for (const r of got.records) {
      const t = day(r.mivchan_acharon_dt), e = day(r.tokef_dt); if (!t || !e) continue;
      const kind = String(r.sug_degem || "").trim() || "-", gap = (e - t) / 864e5 / 30.44;
      const len = gap > 0 && gap <= 8.2 ? "half" : gap >= 9.8 && gap <= 14.2 ? "full" : "other";
      const start = len === "other" ? "-" : ym(back(e, len === "half" ? 6 : 12));
      const k = `${kind}|${y}|${start}`; (T[k] = T[k] || {half: 0, full: 0, other: 0})[len]++;
    }
    await new Promise(r => setTimeout(r, 1500));
  }
}
console.log("cars on the road by model year:", JSON.stringify(seen));
for (const kind of ["P", "M"]) {
  console.log(`\nkind ${kind}: model year | period that began in 2025 or before | in 2026 before November | 2026-11 | 2026-12 | 2027-01 | 2027-02   (half / full)`);
  for (let y = 2004; y <= 2013; y++) {
    const cell = f => { const c = {half: 0, full: 0}; for (const [k, v] of Object.entries(T)) { const [a, b, s] = k.split("|"); if (a === kind && +b === y && s !== "-" && f(s)) { c.half += v.half; c.full += v.full; } } return `${c.half} / ${c.full}`; };
    console.log([y, cell(s => s < "2026-01"), cell(s => s >= "2026-01" && s < "2026-11"), cell(s => s === "2026-11"), cell(s => s === "2026-12"), cell(s => s === "2027-01"), cell(s => s === "2027-02")].join(" | "));
  }
}
