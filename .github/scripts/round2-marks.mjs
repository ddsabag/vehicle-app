// round2-marks.mjs: the four marks of a recorded change in the tests register, every combination of them, counted by filters; and whether a structure mark ever stands alone. Counts only
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", T0 = Date.now(), log = m => console.log(`SCRIPT [${Math.round((Date.now() - T0) / 1000)}s] ${m}`), TECH = "56063a99-8a3e-4ff4-912e-5966c0279bad";
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(API + "?" + new URLSearchParams({resource_id: TECH, ...p}), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await new Promise(r => setTimeout(r, 3000 * i)); } throw new Error("no answer from the register"); }
const K = {structure: "shinui_mivne_ind", gas: "gapam_ind", colour: "shnui_zeva_ind", tyres: "shinui_zmig_ind"}, names = Object.keys(K), out = {}; let sum = 0;
const head = await call({limit: "0"}); log(`${head.total} cars; the marks' own types: ${head.fields.filter(f => Object.values(K).includes(f.id)).map(f => f.id + " " + f.type).join(", ")}`);
for (let m = 0; m < 16; m++) { const f = Object.fromEntries(names.map((n, i) => [K[n], m >> i & 1])), n = (await call({limit: "0", filters: JSON.stringify(f)})).total; sum += n; const k = names.filter((_, i) => m >> i & 1).join(" + ") || "none"; out[k] = n; if (n) log(`${k}: ${n}`); }
log(`sum of the 16 groups ${sum} of ${head.total}; combinations with no car: ${Object.entries(out).filter(([, n]) => !n).map(([k]) => k).join("; ")}`);
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/marks.json", JSON.stringify(out));
