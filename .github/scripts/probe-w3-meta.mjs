// One-off (data thread, weekend audit 5.12.2026, W3): the shape and freshness of every data.gov.il resource the project reads, and the
// Ministry of Transport's other resources we do not read yet. For each resource id found in index.html, the bots (.github/scripts) and the
// Workers: resource_show (update times, format, its package) and datastore_search with limit 0 (fields with types, row count). Then the
// ministry's whole catalogue through package_search (titles, resources, update times). Public metadata only, encrypted like every probe
// output with .github/seo-data.pub.pem; the log prints counts only.
import fs from "node:fs";
import path from "node:path";
import { encrypt } from "./camp-data.mjs";

const API = "https://data.gov.il/api/3/action/";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(act, params, tries = 4) {
  let why = "";
  for (let i = 0; i < tries; i++) {
    await sleep(700);
    try {
      const r = await fetch(API + act + "?" + new URLSearchParams(params), { headers: { "User-Agent": "luchit-probe/1.0" }, signal: AbortSignal.timeout(90000) });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.success) return { ok: true, result: j.result };
      why = `HTTP ${r.status} ${JSON.stringify((j && j.error) || "").slice(0, 200)}`;
    } catch (e) { why = e.name; }
    await sleep(3000 * (i + 1));
  }
  return { ok: false, why };
}
// every resource id the project names, with the files that name it
const files = [ "index.html", ...fs.readdirSync(".github/scripts").filter(f => /\.(mjs|js)$/.test(f)).map(f => path.join(".github/scripts", f)),
  ...fs.readdirSync("worker").flatMap(d => { try { return fs.readdirSync(path.join("worker", d)).filter(f => /\.(m?js)$/.test(f)).map(f => path.join("worker", d, f)); } catch { return []; } }) ];
const where = {};
for (const f of files) {
  let s = ""; try { s = fs.readFileSync(f, "utf8"); } catch { continue; }
  for (const m of s.matchAll(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/g)) (where[m[0]] ||= new Set()).add(f);
}
const out = { at: new Date().toISOString(), used: {}, packages: {}, catalogue: null, errors: [] };
const pkgIds = new Set();
for (const [id, fset] of Object.entries(where)) {
  const rs = await call("resource_show", { id });
  const ds = await call("datastore_search", { resource_id: id, limit: "0" });
  out.used[id] = {
    files: [...fset].sort(),
    resource: rs.ok ? { name: rs.result.name, format: rs.result.format, package_id: rs.result.package_id, last_modified: rs.result.last_modified, metadata_modified: rs.result.metadata_modified, created: rs.result.created, datastore_active: rs.result.datastore_active, url: rs.result.url } : { error: rs.why },
    datastore: ds.ok ? { total: ds.result.total, fields: (ds.result.fields || []).map(f => [f.id, f.type]) } : { error: ds.why },
  };
  if (rs.ok && rs.result.package_id) pkgIds.add(rs.result.package_id);
}
console.log(`resources named in the project: ${Object.keys(where).length}`);
// the packages of those resources, and through them the ministry's organisation
const orgs = new Set();
for (const pid of pkgIds) {
  const p = await call("package_show", { id: pid });
  if (!p.ok) { out.errors.push({ act: "package_show", why: p.why }); continue; }
  const r = p.result;
  out.packages[pid] = { name: r.name, title: r.title, organization: r.organization && r.organization.name, metadata_modified: r.metadata_modified, frequency: (r.extras || []).filter(e => /freq|update|תדירות/i.test(e.key)).map(e => [e.key, e.value]),
    resources: (r.resources || []).map(x => ({ id: x.id, name: x.name, format: x.format, last_modified: x.last_modified, datastore_active: x.datastore_active })) };
  if (r.organization && r.organization.name) orgs.add(r.organization.name);
}
// the whole catalogue of those organisations: what the ministry publishes that the project does not read
out.catalogue = {};
for (const org of orgs) {
  const list = [];
  for (let start = 0; start < 2000; start += 200) {
    const s = await call("package_search", { fq: `organization:${org}`, rows: "200", start: String(start) });
    if (!s.ok) { out.errors.push({ act: "package_search", org, why: s.why }); break; }
    for (const r of s.result.results || []) list.push({ id: r.id, name: r.name, title: r.title, metadata_modified: r.metadata_modified, notes: String(r.notes || "").slice(0, 400),
      resources: (r.resources || []).map(x => ({ id: x.id, name: x.name, format: x.format, last_modified: x.last_modified, datastore_active: x.datastore_active })) });
    if ((s.result.results || []).length < 200) break;
  }
  out.catalogue[org] = list;
}
console.log(`packages ${pkgIds.size}, organisations ${orgs.size}, catalogue entries ${Object.values(out.catalogue).reduce((s, l) => s + l.length, 0)}`);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/w3-meta.enc.json", JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
console.log("written encrypted");
