// 29.11.2026 one-off, Dudu chose "למחוק את ה-5" on the ops card: delete our own test contacts from Brevo.
// A test contact = a +alias of the service mailbox, or a +alias of the account owner's address (the one contact on Brevo's default list 2).
// Exactly 5 must match, or nothing is deleted. The log shows counts only, never an address.
const KEY = process.env.BREVO_API_KEY; if (!KEY) { console.log("no key"); process.exit(1); }
const call = (p, method = "GET") => fetch("https://api.brevo.com/v3" + p, { method, headers: { "api-key": KEY, accept: "application/json" } });
const all = []; for (let off = 0; ; off += 500) { const j = await (await call(`/contacts?limit=500&offset=${off}`)).json(); all.push(...(j.contacts || [])); if (!j.contacts || j.contacts.length < 500) break; }
const base = e => { const [u, h] = e.toLowerCase().split("@"); return h === "gmail.com" ? u.split("+")[0].replace(/\./g, "") : u.split("+")[0] + "@" + h; };
const owners = all.filter(c => c.listIds.length === 1 && c.listIds[0] === 2 && !c.email.includes("+")).map(c => base(c.email));
const ours = new Set(["luchitappservice", ...owners]);
const hit = all.filter(c => c.email.split("@")[0].includes("+") && ours.has(base(c.email)));
console.log("contacts", all.length, "owner", owners.length, "matched", hit.length);
if (owners.length !== 1 || hit.length !== 5) { console.log("not exactly 5 test contacts: nothing deleted"); process.exit(1); }
let ok = 0; for (const c of hit) { const r = await call("/contacts/" + encodeURIComponent(c.email) + "?identifierType=email_id", "DELETE"); if (r.status === 204) ok++; else console.log("delete status", r.status); }
const left = (await (await call("/contacts?limit=50")).json()).contacts?.length;
console.log("deleted", ok, "of 5; contacts left", left);
process.exit(ok === 5 ? 0 : 1);
