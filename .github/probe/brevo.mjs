// One-off, read only (ops, full check 24.12.2026): what /v3/account answers about sending, and when and how the magazine list's contacts came. No address leaves here,
// sealed or not: only the date, the source and whether the address is the project's own.
import fs from "node:fs"; import crypto from "node:crypto";
const E = process.env, key = E.BREVO_API_KEY || E.BREVO_KEY, out = { at: new Date().toISOString() };
const b = async p => { const r = await fetch("https://api.brevo.com/v3" + p, { headers: { "api-key": key, accept: "application/json" }, signal: AbortSignal.timeout(20000) }); return [r.status, await r.json().catch(() => null)]; };
const [s, a] = await b("/account"); console.log("account:", s, "keys:", Object.keys(a || {}).sort().join(","), "| relay.enabled is", typeof a?.relay?.enabled, String(a?.relay?.enabled));
const [ls, l] = await b("/contacts/lists?limit=50&offset=0"); out.lists = (l?.lists || []).map(x => ({ id: x.id, name: x.name, n: x.uniqueSubscribers ?? x.totalSubscribers })); console.log("lists:", ls, "read");
for (const x of out.lists) { const [cs, c] = await b(`/contacts/lists/${x.id}/contacts?limit=100&offset=0`);
  x.contacts = (c?.contacts || []).map(y => ({ created: y.createdAt, source: y.attributes?.SOURCE ?? null, consent: y.attributes?.CONSENT_AT ? "yes" : "no", own: new RegExp(`^(${E.GITHUB_REPOSITORY_OWNER}|luchit)`, "i").test(y.email || ""), blocked: !!y.emailBlacklisted })); console.log("one list:", cs); }
console.log("one list by id:", (await b("/contacts/lists/" + (out.lists[0]?.id ?? 0)))[0], "| a list that is not there:", (await b("/contacts/lists/99999"))[0]);
const bad = await fetch("https://api.brevo.com/v3/account", { headers: { "api-key": "xkeysib-not-a-key", accept: "application/json" }, signal: AbortSignal.timeout(20000) }); console.log("a wrong key answers:", bad.status);
const pem = fs.readFileSync(".github/seo-data.pub.pem", "utf8"), k = crypto.randomBytes(32), iv = crypto.randomBytes(12), c = crypto.createCipheriv("aes-256-gcm", k, iv), data = Buffer.concat([c.update(JSON.stringify(out)), c.final()]);
const env = JSON.stringify({ ek: crypto.publicEncrypt({ key: pem, padding: crypto.constants.RSA_PKCS1_OAEP_PADDING, oaepHash: "sha256" }, k).toString("base64"), iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") });
const b64 = Buffer.from(env).toString("base64"); for (let i = 0; i < b64.length; i += 4000) console.log("ENC64 " + b64.slice(i, i + 4000));
