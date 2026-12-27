// probe-perf branch, not for main. 27.12.2026, measurement thread (proof round, item 3): the dashboard that waits (the Worker of product/site-fixes-2612)
// run here once with the real sources, so its screens can be drawn on my machine and 60 numbers on them asked of Google from scratch (ask2512).
// Taken from live79-probe.mjs: only the Worker's own part. It writes nothing anywhere: KV is read through Cloudflare's API and writes stay in this
// process. Nothing asks luchit.app. Encrypted with .github/seo-data.pub.pem; the log has no numbers of the business.
import crypto from "node:crypto";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
const E = process.env, B = E.B_DIR;   // B: the branch, checked out beside this one
const REAL_FETCH = globalThis.fetch, LIM = 6; let on = 0; const wait = []; let calls = [];
const what = (u, o) => { u = String(u); let b = ""; try { b = typeof o?.body === "string" ? JSON.parse(o.body) : ""; } catch {} return u.replace(/^https:\/\//, "").replace(/\?.*$/, "").slice(0, 90) + (b && b.dimensions ? " " + b.dimensions.map(d => d.name || d).join("+") : ""); };
globalThis.fetch = async (u, o) => {
  if (on >= LIM) await new Promise(r => wait.push(r)); else on++;
  const t = Date.now(), c = [what(u, o), 0, 0]; calls.push(c);
  try { const r = await REAL_FETCH(u, o), body = [204, 304].includes(r.status) ? null : await r.arrayBuffer(); c[1] = r.status; c[2] = Date.now() - t; return new Response(body, { status: r.status, headers: r.headers }); }
  catch (e) { c[1] = String(e.name || e); c[2] = Date.now() - t; throw e; }
  finally { const n = wait.shift(); if (n) n(); else on--; }
};
const WJS = fs.readFileSync(B + "/worker/live/worker.js", "utf8"), toml = fs.readFileSync(B + "/worker/live/wrangler.toml", "utf8");
const tmp = E.RUNNER_TEMP + "/live81-worker.mjs";
fs.writeFileSync(tmp, WJS.replace("export default", "const _default =") + "\nexport { liveData, keptData, jobsRun, rangeData, onlineNow, realtime, report, funnel, cfQuery, ilDay, addDays, REAL, APP, noUndo, googleToken, SC, CUT, BUILD };\n");
const tv = (k, dflt) => (new RegExp("^" + k + '\\s*=\\s*"([^"]+)"', "m").exec(toml) || [0, dflt])[1];
const rawTok = String(E.CLOUDFLARE_API_TOKEN || E.CF_API_TOKEN || ""), bt = /\bBearer\s+([A-Za-z0-9_-]{20,})(?![A-Za-z0-9_-])/.exec(rawTok);
const kvTok = bt ? bt[1] : rawTok.replace(/[^A-Za-z0-9_-]/g, ""), acc = String(E.CF_ACCOUNT_ID || "").trim();
const cf = p => REAL_FETCH("https://api.cloudflare.com/client/v4/accounts/" + acc + p, { headers: { authorization: "Bearer " + kvTok }, signal: AbortSignal.timeout(15e3) });
let ns = null; const own = new Map();   // own: what this run "wrote"
const nsId = async () => ns ??= ((await (await cf("/storage/kv/namespaces?per_page=100")).json()).result || []).find(x => x.title === "luchit-alerts")?.id || "";
const ALERTS = {
  get: async (k, type) => { if (own.has(k)) return type === "json" ? JSON.parse(own.get(k)) : own.get(k); const id = await nsId(); if (!id) return null; const r = await cf("/storage/kv/namespaces/" + id + "/values/" + encodeURIComponent(k)); if (r.status === 404) return null; if (!r.ok) throw new Error("kv " + r.status); return type === "json" ? r.json() : r.text(); },
  put: async (k, v) => { own.set(k, String(v)); }, list: async () => ({ keys: [] }),
};
const kept = new Map(), keyOf = k => String(k.url || k);
globalThis.caches = { default: { match: async k => { const v = kept.get(keyOf(k)); return v ? new Response(v) : undefined; }, put: async (k, r) => { kept.set(keyOf(k), await r.text()); } } };
const env = { ALERTS, GA_PROPERTY_ID: tv("GA_PROPERTY_ID", "557990379"), PLAY_REPORTS_BUCKET: tv("PLAY_REPORTS_BUCKET", "pubsite_prod_4688106336294834537"), GA_SERVICE_ACCOUNT_JSON: E.GA_SERVICE_ACCOUNT_JSON, CF_API_TOKEN: E.CF_API_TOKEN, CF_ACCOUNT_ID: acc };
const W = await import(tmp), ctx = { waitUntil() {} };
const out = { generated: new Date().toISOString(), build: String(W.BUILD || ""), parts: {}, ms: {}, calls: {} };
const part = async (name, fn) => { const t = Date.now(); calls = []; try { out.parts[name] = await fn(); out.ms[name] = Date.now() - t; console.log(name, "ok", out.ms[name], "ms, calls", calls.length); }
  catch (e) { out.parts[name] = { error: String(e.message || e).slice(0, 500) }; out.ms[name] = Date.now() - t; console.log(name, "failed", String(e.message || e).replace(/\d/g, "#").slice(0, 200)); } out.calls[name] = calls; };
const P = out.parts;
// ---- the Worker itself ----
for (const i of [1, 2, 3]) await part("run" + i, async () => { await W.jobsRun(env); return [...own.keys()]; });
await part("jobs", async () => JSON.parse(own.get("lv:jobs") || "null"));
await part("snap", async () => (await W.liveData(env, ctx)).json());
await part("snapAgain", async () => { const d = await (await W.liveData(env, ctx)).json(); return { at: d.at, errors: d.errors }; });
await part("kept", async () => { const r = await W.keptData(env); return r.status === 200 ? r.json() : r.status; });
await part("online", () => W.onlineNow(env));
for (const k of ["lv:goals", "lv:visits-from", "lv:rt:" + W.ilDay(Date.now())]) await part("kv:" + k, () => ALERTS.get(k, "json"));
const td = W.ilDay(Date.now()), y = W.addDays(td, -1), rng = async (f, t) => (await W.rangeData(env, new URL("https://x/live/range?f=" + f + "&t=" + t))).json();
await part("rAll", () => rng("2026-10-15", y)); await part("rOct", () => rng("2026-10-20", "2026-11-09")); await part("r30", () => rng(W.addDays(td, -30), y)); await part("r7", () => rng(W.addDays(td, -7), y)); await part("rNov", () => rng("2026-11-01", "2026-11-30"));
out.cut = [...(W.CUT || [])];
console.log("page errors:", Object.keys(P.snap?.errors || {}).join(", ") || "none", "| cut reports:", out.cut.join(", ") || "none", "| kept copy same as the page:", (() => { const a = { ...(P.snap || {}) }, b = { ...(P.kept || {}) }; for (const k of ["kept", "online", "mins", "events", "calDone", "acts"]) { delete a[k]; delete b[k]; } return JSON.stringify(a) === JSON.stringify(b); })());
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify(out)), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/live81.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
console.log("written, encrypted; parts with errors:", Object.keys(P).filter(k => P[k] && P[k].error).join(", ") || "none");
// run 1: 27.12.2026
