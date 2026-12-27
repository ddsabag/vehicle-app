// Side branch only. Round 2, 27.12.2026: the struck-off vehicles that could stand in the register of private and commercial cars (kinds 100 to 399 without taxis, up to
// 3,500 kg, and private minibuses), against all of them: by brand (the totals of the brand pages) and by model year, with the share that the counted names cover.
// Decides two things: what the brand totals count that is no car (motorcycles, trucks, buses), and whether the average of the counted names stands for all cars.
import fs from "node:fs";
import {brandLabel, makeOf} from "./round2-tree/brands.mjs";
const U = "https://data.gov.il/api/3/action/datastore_search", PAGE = 30000, T0 = Date.now(), sec = () => Math.round((Date.now() - T0) / 1000) + " s";
const GONE = ["851ecab1-0622-4dbe-a6c7-f950cf82abf9", "4e6b9724-4c1e-43f0-909a-154d4cc4e046", "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c"];
const wait = ms => new Promise(r => setTimeout(r, ms)), up = v => String(v ?? "").trim().toUpperCase(), cd0 = x => String(Number(String(x ?? "").trim()) || "");
async function call(p) { for (let i = 1; i <= 8; i++) { try { const j = await (await fetch(U + "?" + new URLSearchParams(p), {signal: AbortSignal.timeout(120000)})).json(); if (j.success) return j.result; } catch {} await wait(3000 * i); } throw new Error("no answer " + JSON.stringify(p).slice(0, 90)); }
async function all(id, fields, f) { let n = 0; for (;;) { const r = (await call({resource_id: id, limit: String(PAGE), offset: String(n), sort: "_id", fields})).records; r.forEach(f); n += r.length; if (r.length < PAGE && !(await call({resource_id: id, limit: "1", offset: String(n), sort: "_id", fields: "_id"})).records.length) return n; } }
const add = (m, k, n = 1) => m.set(k, (m.get(k) || 0) + n);
const here = f => new URL("./round2-tree/" + f, import.meta.url), ms = JSON.parse(fs.readFileSync(here("modelstats.json"), "utf8")), kept = new Set(Object.keys(ms.m));
const labelOf = new Map(Object.entries(ms.mk).filter(([, v]) => v[0]).map(([cd, v]) => { let l = v[0]; try { l = brandLabel(makeOf(v[0])); } catch {} return [cd, l]; }));
const G = (k, w) => k >= 120 && k < 130 || k === 150 ? "taxi" : k >= 100 && k < 200 ? "private" : k >= 200 && k < 400 ? (w > 3500 ? "heavy" : "commercial") : k === 640 ? "minibus" : k >= 600 && k < 700 ? "bus" : k > 0 && k < 100 ? "motorcycle" : k >= 400 && k < 600 ? "trailer" : k >= 700 ? "work" : "none";
const brand = new Map(), year = new Map(), nameless = new Map(), weights = new Map();
for (const id of GONE) console.log("SCRIPT read", await all(id, "tozeret_cd,kinuy_mishari,shnat_yitzur,sug_rechev_cd,mishkal_kolel", r => {
  const k = Number(r.sug_rechev_cd) || 0, w = Number(r.mishkal_kolel) || 0, g = G(k, w), cd = cd0(r.tozeret_cd), y = Number(r.shnat_yitzur), key = cd + "|" + up(r.kinuy_mishari);
  if (labelOf.has(cd)) add(brand, labelOf.get(cd) + "|" + g);
  if (k >= 200 && k < 400) add(weights, !w ? "no weight" : w > 3500 ? "over 3500" : w < 500 ? "under 500" : "500 to 3500");
  if (y >= 2000 && y <= 2026) { add(year, y + "|" + g + "|" + (kept.has(key) ? "kept" : up(r.kinuy_mishari) ? "other name" : "no name")); }
}), sec());
console.log("SCRIPT weights of commercial kinds " + [...weights].map(x => x.join(": ")).join(", "));
const labels = [...new Set([...brand.keys()].map(k => k.split("|")[0]))], T = (l, g) => brand.get(l + "|" + g) || 0, kinds = ["private", "commercial", "minibus", "taxi", "bus", "heavy", "motorcycle", "trailer", "work", "none"];
for (const l of labels.map(l => [l, kinds.reduce((a, g) => a + T(l, g), 0)]).sort((a, b) => b[1] - a[1]).slice(0, 60)) console.log(`SCRIPT B ${l[0]}: all ${l[1]} cars ${T(l[0], "private") + T(l[0], "commercial") + T(l[0], "minibus")} | ` + kinds.map(g => g + " " + T(l[0], g)).join(" "));
for (let y = 2026; y >= 2000; y--) { const q = (g, n) => year.get(`${y}|${g}|${n}`) || 0; console.log(`SCRIPT Y ${y} ` + kinds.map(g => `${g} ${q(g, "kept")}/${q(g, "other name")}/${q(g, "no name")}`).join(" ")); }
console.log("SCRIPT done", sec());
