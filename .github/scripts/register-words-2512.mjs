// Every word and code the registers write in a column that holds a short list of them (data thread, 25.12.2026, a probe for the audit; never for main).
// Counts only, no plate: a column with more than 300 different values is no list and is dropped. QUERIES = names of the registers, or "all".
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {public: "cf29862d-ca25-4691-84f6-1be60dcb4a1e", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", dpf: "7cb2bd95-bf2e-49b6-aea1-fcb5ff6f0473",
  wltp: "142afde2-6228-49f9-8a29-9b6c3a0cbe40", recalls: "2c33523f-87aa-44ec-a736-edbb0a82975e", recall: "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", tag: "c8b9f9c8-4612-4068-934f-d4acd2e3c06e", inactive: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", inactive2: "6f6acd03-f351-4a8f-8ecf-df792f4f573a",
  cancel: "851ecab1-0622-4dbe-a6c7-f950cf82abf9", cancel2010: "4e6b9724-4c1e-43f0-909a-154d4cc4e046", cancel2000: "ec8cbc34-72e1-4b69-9c48-22821ba0bd6c", tech: "56063a99-8a3e-4ff4-912e-5966c0279bad", active: "053cea08-09bc-40ec-8f7a-156f0677aff3", owners: "bb2355dc-9ec7-4f06-9c3f-3344672171da", cont: "0866573c-40cd-4ca8-91d2-9dd2d7a492e5"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(180000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 80)); }
const NOT = /rechev$|^mispar|^MISPAR|misgeret|shilda|_dt$|TAARICH|^tozeret|^degem|^tozar|^TOZAR|^DEGEM|^shem|^YEVUAN|^tzeva_cd|kinuy|manoa|^zmig|zmig_|mishkal|^TEUR|^RECALL_ID|TELEPHONE|WEBSITE|^_id$|koah|hespek|^mehir|kilometer|moed|shnat|SHNAT|BUILD|^CO|kamut|madad|^kosher|gova|orech|rohav|nefah|nefach/i;
const LIKE = /^(tzeva_rechev|sug_|SUG|kvu|kvutz|ramat_|merkav|baalut$|bitul_(cd|nm)|hanaa|technolog|delek|automatic|grira|horaat|mkoriut|OFEN|galgaley)|(_ind|_nm|_cd|_EU|hatkana)$/;
const S = v => String(v ?? "").replace(/\d{5,}/g, "<n>"), out = {}, want = (process.env.QUERIES || "all").split(","), CAP = 300;
for (const [k, id] of Object.entries(ID)) { if (!want.includes("all") && !want.includes(k)) continue;
  try { const head = await call({resource_id: id, limit: "1"}), cols = head.fields.map(f => f.id).filter(c => LIKE.test(c) && (c === "tzeva_rechev" || c === "SUG TAV" || c === "kvutzat_sug_rechev" || c === "shinui_zmig_ind" || !NOT.test(c))), M = Object.fromEntries(cols.map(c => [c, new Map()])), over = []; let n = 0;
    if (!cols.length) { out[k] = {rows: head.total, all: head.fields.map(f => f.id)}; continue; }
    for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields: cols.join(",")});
      for (const x of r.records) { n++; for (const c in M) { const w = x[c] === null || x[c] === undefined ? "(null)" : S(x[c]), m = M[c]; m.set(w, (m.get(w) || 0) + 1); } }
      for (const c of Object.keys(M)) if (M[c].size > CAP) { over.push(c); delete M[c]; }
      if (r.records.length < PAGE || !Object.keys(M).length) break; }
    out[k] = {rows: n, free: over, all: head.fields.map(f => f.id), words: Object.fromEntries(Object.entries(M).map(([c, m]) => [c, Object.fromEntries([...m].sort((a, b) => b[1] - a[1]))]))}; log(`${k}: ${n} rows, ${Object.keys(M).length} lists, ${over.length} free, ${calls} requests`);
  } catch (e) { out[k] = {error: e.message}; log(`${k}: ${e.message}`); }
  fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/register-words.json", JSON.stringify(out, null, 1)); }
