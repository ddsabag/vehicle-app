// probe-perf branch, not for main. 28.12.2026, measurement thread: a few pages exactly as the site serves them, one request each, so that the day of a release can be
// compared with the commit it came from. The question file names the pages; for the main page its own script is asked as well. Read only. Encrypted like the other
// answers (.github/seo-data.pub.pem), although everything in it is public.
import crypto from "node:crypto";
import fs from "node:fs";
const Q = JSON.parse(fs.readFileSync(".github/page2912.json", "utf8")), paths = (Q.paths || []).filter(p => /^\/[\w./-]*$/.test(p)).slice(0, 8), P = {};
const get = async p => {
  try { const r = await fetch("https://luchit.app" + p, { headers: { "cache-control": "no-cache" }, signal: AbortSignal.timeout(30e3) }), body = await r.text();
    P[p] = { status: r.status, type: r.headers.get("content-type"), cache: r.headers.get("cf-cache-status"), body }; console.log(p, r.status, body.length); return body; }
  catch (e) { P[p] = { error: String(e.message || e) }; console.log(p, "no answer"); return ""; }
};
for (const p of paths) { const s = /src="(\/app\.[0-9a-f]+\.js)"/.exec(await get(p)); if (p === "/" && s) await get(s[1]); }
const key = crypto.randomBytes(32), iv = crypto.randomBytes(12), ci = crypto.createCipheriv("aes-256-gcm", key, iv), enc = Buffer.concat([ci.update(JSON.stringify({ at: new Date().toISOString(), parts: P })), ci.final()]);
const ek = crypto.publicEncrypt({ key: fs.readFileSync(".github/seo-data.pub.pem", "utf8"), padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, key);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/page.enc.json", JSON.stringify({ v: 1, ek: ek.toString("base64"), iv: iv.toString("base64"), tag: ci.getAuthTag().toString("base64"), data: enc.toString("base64") }));
