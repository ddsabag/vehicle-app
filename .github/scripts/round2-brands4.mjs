// Side branch only. Round 2, 27.12.2026: the makers' pages say how many of every 1,000 cars on the road have an open recall. Counted again by the maker's name as the register
// of cars on the road writes it, from every row of it. Counts only, never a plate.
import fs from "node:fs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const wait = ms => new Promise(r => setTimeout(r, ms)), say = (...a) => console.log("SCRIPT", ...a);
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer"); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const src = fs.readFileSync(new URL("round2-brands.mjs", import.meta.url), "utf8"), RX = Function("return " + src.match(/const RX = (\{[\s\S]*?\});/)[1])(), of = n => Object.keys(RX).find(k => RX[k].test(n));
const open = new Set(); say("open recalls, rows", await all("36bf1404-0be4-49d2-82dc-2f1ead4a8b93", "MISPAR_RECHEV", r => open.add(Number(r.MISPAR_RECHEV))), "cars", open.size, sec());
const C = {}; say("on the road", await all("053cea08-09bc-40ec-8f7a-156f0677aff3", "mispar_rechev,tozeret_nm", r => { const k = of(String(r.tozeret_nm ?? "").trim()); if (!k) return; const t = (C[k] ||= [0, 0]); t[0]++; if (open.has(Number(r.mispar_rechev))) t[1]++; }), sec());
for (const k of Object.keys(RX)) say(`${k} cars ${C[k][0]} recall ${C[k][1]} per1000 ${(C[k][1] / C[k][0] * 1000).toFixed(2)}`);
