// Answers the page's and the audit's requests from the store site-bulk-truth.mjs has read (AUDIT_LOCAL_MOCK for site-data-audit.mjs). Lives on the runner only.
import fs from "node:fs";
const S = JSON.parse(fs.readFileSync(process.env.BULK_STORE, "utf8")), PART = Number(process.env.BULK_PART || 0), OF = Number(process.env.BULK_OF || 1), CAT = process.env.CAT;
export const plates = S.plates.filter((_, i) => i % OF === PART);
export const tallyOf = new Map(plates.map(p => [String(p.plate), p]));
const same = (a, b) => String(a ?? "").trim() === String(b ?? "").trim() || (!isNaN(Number(a)) && !isNaN(Number(b)) && String(a).trim() !== "" && String(b).trim() !== "" && Number(a) === Number(b));
const cmp = (a, b) => a === b ? 0 : a === null || a === undefined ? 1 : b === null || b === undefined ? -1 : !isNaN(Number(a)) && !isNaN(Number(b)) ? Number(a) - Number(b) : String(a) < String(b) ? -1 : 1;
export function answer(u) {
  const q = new URL(u).searchParams, id = q.get("resource_id") || "", lim = q.has("limit") ? Number(q.get("limit")) : 100, off = Number(q.get("offset") || 0), sort = q.get("sort") || "";
  let f = {}; try { f = JSON.parse(q.get("filters") || "{}"); } catch {}
  let rows = [], total = null; const P = S.byPlate[id], M = S.byModel[id], keys = Object.keys(f);
  if (P && P.field in f) { for (const v of [].concat(f[P.field])) rows.push(...(P.rows[P.text ? String(v) : String(Number(v))] || [])); }
  else if (P && !keys.length) total = P.total;
  else if (M && "tozeret_cd" in f && "degem_cd" in f) { for (const d of [].concat(f.degem_cd)) rows.push(...(M[Number(f.tozeret_cd) + "|" + Number(d)] || [])); }
  else if (id === S.recallsId) rows = S.recalls;
  else return {success: true, result: {records: [], total: 0, fields: [], unknown: true}};
  rows = rows.filter(r => Object.entries(f).every(([k, v]) => Array.isArray(v) ? v.some(x => same(r[k], x)) : same(r[k], v)));
  if (sort && sort !== "_id") { const by = sort.split(",").map(s => s.trim().split(/\s+/)); rows = rows.map((r, i) => [r, i]).sort((a, b) => { for (const [k, d] of by) { const c = cmp(a[0][k], b[0][k]); if (c) return d === "desc" ? -c : c; } return a[1] - b[1]; }).map(x => x[0]); }
  return {success: true, result: {records: rows.slice(off, off + lim), total: total ?? rows.length, fields: []}};
}
export function rawFile(u) { const m = String(u).split("?")[0].match(/\/catalog-data\/((?:meta|c\/\d+|c\/\d+\/\w+|r\/\d+)\.json)$/); return m && fs.existsSync(`${CAT}/${m[1]}`) ? {type: "application/json", body: fs.readFileSync(`${CAT}/${m[1]}`, "utf8")} : null; }
