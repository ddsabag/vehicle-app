// PROBE, never for main. How long is each of the ministry's registers empty or half loaded while it is rebuilt at night, and when?
// Every round reads the row count (limit=0) of every register the page asks, prints only counts, and keeps the pace under 45 requests a minute.
// QUERIES: "minutes=80;every=45"
import fs from "node:fs";
const OPTS = Object.fromEntries(String(process.env.QUERIES || "").split(";").map(s => s.split("=")).filter(a => a[1]));
const MIN = Number(OPTS.minutes || 80), EVERY = Number(OPTS.every || 45) * 1000, API = "https://data.gov.il/api/3/action/";
const html = fs.readFileSync("index.html", "utf8");
const a = html.slice(html.indexOf("const PLATE_SETS"), html.indexOf("const MODEL_SETS")), b = html.slice(html.indexOf("const MODEL_SETS")).slice(0, 600);
const SETS = [...[...a.matchAll(/\{key:"([^"]+)",\s*id:"([0-9a-f-]{36})"/g)].map(m => [m[1], m[2]]), ...[...b.matchAll(/(\w+):\s*"([0-9a-f-]{36})"/g)].map(m => ["model." + m[1], m[2]])];
const sleep = ms => new Promise(r => setTimeout(r, ms)), hm = t => new Date(t).toISOString().slice(11, 19), T0 = Date.now();
const read = async (act, q) => { const t = Date.now(); try { const r = await fetch(API + act + "?" + new URLSearchParams(q), {headers: {Accept: "application/json", "User-Agent": "luchit-data-audit/1.0"}, signal: AbortSignal.timeout(20000)});
  if (!r.ok) return {err: "HTTP " + r.status, ms: Date.now() - t}; const j = await r.json(); return j.success ? {res: j.result, ms: Date.now() - t} : {err: "CKAN", ms: Date.now() - t}; } catch (e) { return {err: String(e.name || e).slice(0, 30), ms: Date.now() - t}; } };
const LOG = Object.fromEntries(SETS.map(([k]) => [k, []])), MODI = {};
for (const [k, id] of SETS) { const r = await read("resource_show", {id}); MODI[k] = [r.res ? r.res.last_modified || r.res.metadata_modified : r.err]; await sleep(700); }
for (let round = 0; Date.now() - T0 < MIN * 60000; round++) {
  const t0 = Date.now();
  for (const [k, id] of SETS) { const r = await read("datastore_search", {resource_id: id, limit: "0"}); LOG[k].push({t: Date.now(), n: r.res ? r.res.total : null, err: r.err || "", ms: r.ms}); await sleep(Math.max(0, 900 - r.ms)); }
  const line = SETS.map(([k]) => { const l = LOG[k], c = l[l.length - 1], p = l[l.length - 2]; return !p || p.n !== c.n ? `${k}=${c.n ?? c.err}` : ""; }).filter(Boolean).join(" ");
  if (line) console.log(`${hm(t0)} ${line}`);
  const w = t0 + EVERY - Date.now(); if (w > 0) await sleep(w);
}
for (const [k, id] of SETS) { const r = await read("resource_show", {id}); MODI[k].push(r.res ? r.res.last_modified || r.res.metadata_modified : r.err); await sleep(700); }
console.log(`\n===== ${hm(T0)} to ${hm(Date.now())} UTC, ${LOG.active.length} rounds`);
for (const [k] of SETS) {
  const l = LOG[k], max = Math.max(...l.map(x => x.n ?? 0)), low = l.filter(x => x.n !== null && x.n < max * 0.98), zero = l.filter(x => x.n === 0), bad = l.filter(x => x.n === null), ms = l.map(x => x.ms).sort((x, y) => x - y);
  const spans = []; for (const x of low) { const s = spans[spans.length - 1]; if (s && x.t - s[1] < EVERY * 2.2) { s[1] = x.t; s[2] = Math.min(s[2], x.n); } else spans.push([x.t, x.t, x.n]); }
  console.log(`REG ${k.padEnd(14)} max=${max} last=${l[l.length - 1].n} rounds=${l.length} low=${low.length} zero=${zero.length} failed=${bad.length} | median ${ms[ms.length >> 1]} ms, worst ${ms[ms.length - 1]} ms | low from-to (least): ${spans.map(s => `${hm(s[0])}-${hm(s[1])} (${s[2]})`).join(", ") || "never"} | modified ${MODI[k].join(" -> ")}`);
}
fs.mkdirSync("out", {recursive: true}); fs.writeFileSync("out/reload.json", JSON.stringify({from: T0, to: Date.now(), sets: LOG, modified: MODI}));
