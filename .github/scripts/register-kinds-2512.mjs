// What kind of vehicle each register holds, and how many of its figures are none (data thread, 25.12.2026, a probe for the audit; never for main). Counts only: no plate is asked for, printed or kept.
import fs from "node:fs";
const API = "https://data.gov.il/api/3/action/datastore_search", PAGE = 32000, T0 = Date.now(), log = m => console.log(`[${Math.round((Date.now() - T0) / 1000)}s] ${m}`);
const ID = {moto: "bf9df4e2-d90d-4c0a-a400-19e15af8e95f", heavy: "cd3acc5c-03c3-4c89-9c54-d40f93c0d790", import: "03adc637-b6fe-402b-9937-7c3d3afc9140", inactive2: "6f6acd03-f351-4a8f-8ecf-df792f4f573a",
  active: "053cea08-09bc-40ec-8f7a-156f0677aff3", inactive: "f6efe89a-fb3d-43a4-bb61-9bf12a9b9099", cancel: "851ecab1-0622-4dbe-a6c7-f950cf82abf9"};
let calls = 0, last = 0;
async function call(params, tries = 8) { for (let i = 0; i < tries; i++) { const w = last + 1200 - Date.now(); if (w > 0) await new Promise(r => setTimeout(r, w)); last = Date.now(); calls++;
    try { const r = await fetch(API + "?" + new URLSearchParams(params), {signal: AbortSignal.timeout(120000)}); const j = await r.json(); if (j.success) return j.result; } catch {}
    await new Promise(r => setTimeout(r, 4000 * (i + 1))); } throw new Error("failed " + JSON.stringify(params).slice(0, 100)); }
const S = v => String(v ?? "").replace(/\s+/g, " ").trim(), N = x => Number(S(x).replace(/,/g, "")), empty = x => x == null || /^[\s\x1a+.\/\\%-]*$/.test(String(x));
// the page's own rules (data/fixes-2712)
const tyreSize = x => { const t = String(x).replace(/[\\\x1a]/g, "/").replace(/\/\/+/g, "/").replace(/\s+/g, " ").replace(/^[ /-]+|[ /]+$/g, "")
  .replace(/^(P?\d{3}) ?\/ ?(\d{2}) ?[/-]? ?(Z?R) ?[/-]? ?(\d{2})(?!\d)/i, (m, w, h, r, d) => `${w}/${h}${r}${d}`.toUpperCase()).replace(/^([123]\d[05])([2-9][05])([12]\d)(?!\d)/, "$1/$2R$3");
  return /\d(?:\D*\d){3}|\d ?[RX-] ?\d\d/i.test(t) ? t : ""; };
const euClass = v => S(v.tkina_EU || v.sug_rechev_EU_cd).toUpperCase(), kindText = v => `${v.kvutzat_sug_rechev || ""} ${v.sug_rechev_nm || ""}`;
const kindOf = (key, v) => { const t = kindText(v), eu = euClass(v), tr = /גרור|נגרר|נתמך/.test(t) || /^O\d$/.test(eu); if (tr) return "trailer";
  if (key === "moto" || /^L\d$/.test(eu) || /אופנוע|קטנוע/.test(t)) return "two-wheeler"; if (/טרקטור|מדברי/.test(t)) return "quad or tractor"; if (key === "heavy" || /^([MN][23]|T\d)$/.test(eu)) return "heavy"; return "car"; };
const WANT = ["kvutzat_sug_rechev", "sug_rechev_nm", "tkina_EU", "sug_rechev_EU_cd", "sug_delek_nm", "nefach_manoa", "mishkal_kolel", "mishkal_azmi", "mishkal_mitan_harama", "hanaa_nm", "degem_manoa", "degem_nm", "kinuy_mishari", "ramat_gimur", "zmig_kidmi", "zmig_ahori", "mida_zmig_kidmi", "mida_zmig_ahori", "tozeret_nm"], out = {};
for (const [k, id] of Object.entries(ID)) { if (process.env.QUERIES && !process.env.QUERIES.split(",").includes(k)) continue;
  const head = await call({resource_id: id, limit: "1"}), cols = head.fields.map(f => f.id), want = WANT.filter(c => cols.includes(c)), K = {}, D = {}; let n = 0;
  for (let off = 0; ; off += PAGE) { const r = await call({resource_id: id, limit: String(PAGE), offset: String(off), sort: "_id", fields: want.join(",")});
    for (const x of r.records) { n++; const o = K[kindOf(k, x)] ||= {rows: 0}, add = c => { o[c] = (o[c] || 0) + 1; }; o.rows++;
      const fuel = S(x.sug_delek_nm), ev = /חשמל/.test(fuel) && !/בנזין|דיזל/.test(fuel), cc = N(x.nefach_manoa); if (ev) { add("electric"); if (cc > 0) add("electric, with an engine size"); }
      if (cc > 0 && cc < 10) add("engine of 1 to 9 cc"); if (cc === 99999) add("engine of 99999 cc");
      if (["mishkal_kolel", "mishkal_azmi", "mishkal_mitan_harama"].some(c => { const g = N(x[c]); return g > 0 && g < 10 || g === 99999; })) add("weight of 1 to 9 or 99999 kg");
      if (S(x.hanaa_nm) === "חסר הנעה") add("drive missing in words"); if (/^0+$/.test(S(x.hanaa_nm))) add("drive 0");
      for (const c of ["degem_manoa", "degem_nm", "kinuy_mishari", "ramat_gimur"]) { const t = S(x[c]); if (/^0+$/.test(t)) add(c + " of zeros"); else if (t && empty(t)) add(c + " a lone sign"); }
      const ty = ["zmig_kidmi", "zmig_ahori", "mida_zmig_kidmi", "mida_zmig_ahori"].map(c => x[c]).filter(t => !empty(t)); if (ty.length) { add("with a tyre size"); for (const t of ty) if (!tyreSize(t)) { const z = S(t).slice(0, 14); D[z] = (D[z] || 0) + 1; } if (ty.some(t => !tyreSize(t))) add("tyre: no size"); if (ty.some(t => /^\s*[123]\d[05][2-9][05][12]\d(?!\d)/.test(String(t)))) add("tyre: typed with no signs"); if (ty.some(t => /[\x1a]/.test(String(t)))) add("tyre: a lost letter"); if (ty.some(t => /^\s*-/.test(String(t)))) add("tyre: a leading minus"); }
    }
    if (r.records.length < PAGE) break; }
  out[k] = {rows: n, total: head.total, cols: want, kinds: K, dropped: Object.fromEntries(Object.entries(D).sort((a, b) => b[1] - a[1]).slice(0, 250)), droppedKinds: Object.keys(D).length}; log(`${k}: ${n} rows, ${calls} requests`);
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/kinds.json", JSON.stringify(out, null, 1)); console.log(JSON.stringify(out));
