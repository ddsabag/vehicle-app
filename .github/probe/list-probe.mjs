// 29.11.2026 one-off, read only: every Brevo contact with its lists, source, consent and block state, for Dudu's list clean-up.
// Addresses never reach the log: the dump is encrypted with .github/seo-data.pub.pem; the log shows counts only.
import crypto from "node:crypto"; import fs from "node:fs";
const KEY = process.env.BREVO_API_KEY; if (!KEY) { console.log("no key"); process.exit(1); }
const api = async p => { const r = await fetch("https://api.brevo.com/v3" + p, { headers: { "api-key": KEY, accept: "application/json" } }); if (!r.ok) throw new Error(p + " " + r.status); return r.json(); };
const lists = (await api("/contacts/lists?limit=50")).lists.map(l => ({ id: l.id, name: l.name, n: l.totalSubscribers, bl: l.totalBlacklisted }));
const contacts = [];
for (let off = 0; ; off += 500) { const j = await api(`/contacts?limit=500&offset=${off}`); contacts.push(...(j.contacts || [])); if (!j.contacts || j.contacts.length < 500) break; }
const rows = contacts.map(c => ({ e: c.email, l: c.listIds, bl: c.emailBlacklisted, at: c.createdAt, src: c.attributes?.SOURCE || "", con: c.attributes?.CONSENT_AT || "", co: c.attributes?.COMPANY_NAME ? 1 : 0, key: c.attributes?.KEY_ID ? 1 : 0 }));
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12);
const c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify({ lists, rows })), c.final()]);
const out = { ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
console.log("lists", lists.length, "contacts", rows.length);
console.log("ENC " + JSON.stringify(out));
