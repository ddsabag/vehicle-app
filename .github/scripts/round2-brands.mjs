// Side branch only. Round 2, 27.12.2026: the totals printed on the 28 makers' pages (round2-brands.json), counted again without any code of the pages.
// On the road: the server's own totals by the maker's name as the register writes it (no row is read). Off the road: every row of the three registers of vehicles
// struck off, by the maker's name and by the WORDS of the vehicle's kind (the pages go by its code). Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), N = v => Number(String(v ?? "").trim()) || 0, say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const ACTIVE = "053cea08-09bc-40ec-8f7a-156f0677aff3", GONE = {"2016 on": "851ecab1-0622-4dbe-a6c7-f950cf82abf9", "old A": "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "old B": "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"};
const RX = {audi: /^(אאודי|אודי)/, byd: /^בי ווי די/, chery: /^צ'רי/, chevrolet: /^שברולט/, citroen: /^סיטרואן/, dacia: /^(דאצ'יה|דאציה)/, daihatsu: /^דייהטסו/, ford: /^פורד/, geely: /^ג'ילי/, honda: /^הונדה/, hyundai: /^יונדאי/, isuzu: /^איסוזו/, jaecoo: /^ג'אקו/,
  kia: /^קיה/, mazda: /^מזדה/, mg: /^(מ\.? ?ג'?י|אמ\.? ?ג'?י|MG)/, mitsubishi: /^מיצובישי/, nissan: /^ניסאן/, opel: /^אופל/, peugeot: /^פיג'ו/, renault: /^רנו/, seat: /^סיאט/, skoda: /^סקודה/, subaru: /^סובארו/, suzuki: /^(סוזוקי|מרוטי)/, tesla: /^טסלה/, toyota: /^טויוטה/, volkswagen: /^פולקסווגן/};
const want = JSON.parse(fs.readFileSync(new URL("round2-brands.json", import.meta.url), "utf8")), of = n => Object.keys(RX).filter(k => RX[k].test(n));
const act = {}, off = {}, seen = new Map(), names = new Map();
// every name of a maker in the register of cars on the road, then the server's total for it
{ let o = 0; for (;;) { const r = (await call({resource_id: ACTIVE, distinct: "true", fields: "tozeret_nm", limit: "32000", offset: String(o)})).records; for (const x of r) names.set(String(x.tozeret_nm ?? ""), 0); o += r.length; if (r.length < 32000) break; } }
say("names of makers on the road", names.size, sec());
let sum = 0; for (const raw of names.keys()) { const k = of(raw.trim()); if (k.length > 1) say("two brands for one name", raw, k); if (!k.length) continue; const t = (await call({resource_id: ACTIVE, limit: "0", filters: JSON.stringify({tozeret_nm: raw})})).total; act[k[0]] = (act[k[0]] || 0) + t; sum += t; }
say("cars on the road of the 28 makers", sum, sec());
const SMALL = /^(משא|מרכב אחוד|אמבולנס|אוטובוס זעיר פרטי)/, CARS = /^(פרטי|משא|מרכב אחוד|אמבולנס|רכב מדברי|רכב סיור|סיור|אוטובוס זעיר פרטי)/, byWords = (w, kg) => w === "" ? !(kg > 3500) : CARS.test(w) && !(SMALL.test(w) && kg > 3500);
let empty = 0; for (const [reg, id] of Object.entries(GONE)) say("read", reg, await all(id, "tozeret_nm,sug_rechev_nm,mishkal_kolel", r => { const k = of(String(r.tozeret_nm ?? "").trim()); if (!k.length) return; const w = String(r.sug_rechev_nm ?? "").trim(); if (!w) empty++; if (byWords(w, N(r.mishkal_kolel))) off[k[0]] = (off[k[0]] || 0) + 1; }), sec());
say("rows of the 28 with no kind", empty);
let a1 = 0, o1 = 0; for (const [k, [label, , a, o]] of Object.entries(want)) { const da = (act[k] - a) / a * 100, dо = (off[k] - o) / o * 100; if (Math.abs(da) <= 1) a1++; if (Math.abs(dо) <= 1 || Math.abs(off[k] - o) <= 10) o1++; say(`${k} on the road: page ${a}, here ${act[k]} (${da.toFixed(2)}%); off: page ${o}, here ${off[k]} (${dо.toFixed(2)}%)`); }
say(`on the road within 1%: ${a1} of ${Object.keys(want).length}; off the road within 1% or ten cars: ${o1} of ${Object.keys(want).length}; ${sec()}`);
