// 25.12.2026 (measurement, probe-perf only, never main; second round of the check, Dudu 25.12 05:24 UTC): what Google Play itself wrote down about
// installs, removals, the store page and ratings, to stand beside what Google Analytics says. Read-only, encrypted output on play2512-out.
import crypto from "node:crypto";
import fs from "node:fs";
const E = process.env;
const WJS = fs.readFileSync(E.W_JS || "worker/live/worker.js", "utf8");
const NAMES = ["report", "REAL", "APP", "actsGet", "cfQuery", "ilDay", "addDays", "goalRows", "goalSide", "goalsGet", "gTick", "gView", "collect", "fdRead", "withReal", "googleToken", "csvText", "csvRows", "isoDay"];
const have = NAMES.filter(n => new RegExp("(?:const|let|function)\\s+" + n + "\\b").test(WJS));
const src = WJS.replace("export default", "const _default =") + "\nexport { " + have.join(", ") + " };\n";
const tmp = E.W_TMP || "/tmp/play2512-worker.mjs";
fs.writeFileSync(tmp, src);
const toml = fs.existsSync(E.W_TOML || "") ? fs.readFileSync(E.W_TOML, "utf8") : "";
const tv = (k, dflt) => (new RegExp("^" + k + '\\s*=\\s*"([^"]+)"', "m").exec(toml) || [0, dflt])[1];
const rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
const cf = p => fetch("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
let ns = null;
const nsId = async () => ns ??= ((await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || []).find(x => x.title === "luchit-alerts")?.id || "";
const ALERTS = {
  get: async (k, type) => { const id = await nsId(); if (!id) return null; const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); if (r.status === 404) return null; if (!r.ok) throw new Error("kv " + r.status); return type === "json" ? r.json() : r.text(); },
  put: async () => {}, delete: async () => {}, list: async () => ({ keys: [] }),
};
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", ""), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", ""),
  GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
const W = await import(tmp);
const out = { generated: new Date().toISOString(), exported: have, parts: {}, ms: {} };
const part = async (name, fn) => { const t = Date.now(); try { out.parts[name] = await fn(); out.ms[name] = Date.now() - t; console.log(name, "ok", out.ms[name], "ms"); }
  catch (e) { out.parts[name] = { error: String(e.message || e).replace(/[A-Za-z0-9_-]{20,}/g, "***").slice(0, 400) }; out.ms[name] = Date.now() - t; console.log(name, "failed", String(e.message || e).replace(/\d/g, "#").slice(0, 120)); } };
// the store's own files, row by row: installs and removals per day, visitors and installs of the store page, ratings (October to December 2026)
await part("play", async () => {
  const bucket = String(env.PLAY_REPORTS_BUCKET || "").trim().replace(/^gs:\/\//, "").split("/")[0]; if (!bucket) throw new Error("no bucket");
  const H = { authorization: "Bearer " + await W.googleToken(env) }, B = "https://storage.googleapis.com/storage/v1/b/" + encodeURIComponent(bucket) + "/o";
  const get = async u => { const r = await fetch(u, { headers: H, signal: AbortSignal.timeout(30e3) }); if (!r.ok) throw new Error(r.status + ""); return r; };
  const names = []; for (const pre of ["stats/installs/", "stats/store_performance/", "stats/ratings/", "stats/crashes/"]) { let pt = "";
    do { const j = await (await get(B + "?prefix=" + encodeURIComponent(pre) + "&fields=items(name,updated),nextPageToken" + (pt ? "&pageToken=" + encodeURIComponent(pt) : ""))).json(); for (const it of j.items || []) names.push([it.name, it.updated]); pt = j.nextPageToken || ""; } while (pt); }
  const o = { files: names.map(([n, u]) => n.replace(/^stats\//, "") + " " + String(u).slice(0, 16)), t: {} };
  for (const [n] of names) {
    if (!/_2026(10|11|12)_(overview|country|traffic_source|app_version|device)\.csv$/.test(n)) continue; if (/device\.csv$/.test(n) && !/installs/.test(n)) continue;
    const kind = n.split("/")[1] + "/" + n.replace(/^.*_\d{6}_/, "").replace(/\.csv$/, ""), rows = W.csvRows(W.csvText(await (await get(B + "/" + encodeURIComponent(n) + "?alt=media")).arrayBuffer()));
    if (!rows.length) continue; const T = o.t[kind] ||= { cols: Object.keys(rows[0]), rows: [] };
    for (const r of rows) { const v = T.cols.map(c => r[c]); if (/country$/.test(kind) && !v.some(x => /^(IL|Israel)$/.test(String(x)))) continue; if (/installs\/device$/.test(kind)) continue; T.rows.push(v.map(x => /^com\.ddsabag/.test(String(x)) ? "" : x)); }
  }
  return o; });
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv);
const enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync("out/play.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
fs.writeFileSync("out/run.txt", (E.GITHUB_RUN_ID || "local") + "\n");
console.log("written, encrypted; parts with errors:", Object.keys(out.parts).filter(k => out.parts[k] && out.parts[k].error).join(", ") || "none");
