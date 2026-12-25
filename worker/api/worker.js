// luchit-api: double opt-in for the magazine newsletter, without a database and without Brevo's double-opt-in feature.
//   POST /api/subscribe  { email, consent:true, website:"" }  -> sends a confirmation mail (Brevo transactional API) with a signed, 48h link
//   GET  /api/confirm?e=<email>&x=<expiry>&t=<signature>      -> verifies the signature, adds the contact to the Brevo list, redirects to /magazine/?subscribed=1
//   GET  /api/health                                          -> { mail: ok | refused | off | list | unreachable }: does Brevo take this Worker's key today (read once a day by infra-watch.mjs)
//   POST /api/waitlist   { name, company, type, interest, email, phone, notes, consent:true, website:"" } -> business waitlist (/business/): contact into Brevo list BREVO_B2B_LIST_ID,
//                        a notification mail to NOTIFY_TO, and (optional) a cookie-less GA4 event b2b_lead_submit through the Measurement Protocol
//   POST /api/business-key { name, company, type, size, email, phone, notes, consent:true, marketing?:true, website:"" } -> the dealer beta (strategy's dealer offer, Dudu 20.11.2026,
//                        phase 1): a contact (no list), and a signed dealer key LD1.<payload>.<sig> mailed to the address (never in the
//                        answer, so the address is verified). Off (404) unless flags.json on the flags branch says "biz_signup": true.
//                        Secret BIZ_SIGNING_KEY (Ed25519 private key, PKCS8 base64; Dudu pastes it, made by biz-keygen.mjs). Var BIZ_KEY_EXP (YYYY-MM-DD, default 2027-06-30, a technical ceiling).
// A confirmed subscription also sends (optional) a cookie-less GA4 event newsletter_confirm, so /live can count subscribers.
// Route: luchit.app/api/*   Secret: BREVO_KEY (also signs the links; CONFIRM_SECRET is used instead if you set it)   Vars: BREVO_LIST_ID, BREVO_B2B_LIST_ID, NOTIFY_TO
// Optional for the GA4 event: GA_MEASUREMENT_ID (var, G-XXXXXXXX of a web data stream) and GA_API_SECRET (secret).
// Limits on the two routes that send mail (ops 7.11.2026, the CEO checklist: the Origin check stops browsers only, so a script could make
// this Worker mail any address and spend Brevo's 300 a day): per sender IP 5 mails an hour on each route, per address 3 confirmation mails
// a day (more: answered ok, nothing sent), and 150 confirmation mails a day in all. Counters live in the edge cache (caches.default, per data
// center, keys hashed): no new Cloudflare resource; a limit that cannot be read lets the request through, as before.
// The visible mail is email/confirm.html in the repo; CONFIRM_HTML below is that file with the link as {{CONFIRM_URL}} (regenerate it when the design changes).
const ORIGIN = "https://luchit.app";
const TTL_MS = 48 * 3600 * 1000;
const CONFIRM_HTML = "<!doctype html>\n<html lang=\"he\" dir=\"rtl\"><head><meta charset=\"utf-8\"><meta name=\"viewport\" content=\"width=device-width,initial-scale=1\"><meta name=\"color-scheme\" content=\"light dark\"><meta name=\"supported-color-schemes\" content=\"light dark\">\n<title>לוחית</title>\n<style>\nbody{margin:0;padding:0;background:#f1f3f7;-webkit-text-size-adjust:100%}\ntable{border-collapse:collapse}\na{color:#2457c5}\n@media (max-width:620px){.px{padding-left:22px!important;padding-right:22px!important}.h1{font-size:23px!important}.btn a{display:block!important;text-align:center!important}}\n@media (prefers-color-scheme:dark){\n  body,.bg{background:#0d1118!important}\n  .card{background:#161c27!important}\n  .tx{color:#e9edf3!important}\n  .mu{color:#9aa4b6!important}\n  .ln{border-color:#2a3342!important;background:#2a3342!important}\n  .tile{background:#1d2532!important}\n  a{color:#8fb4ff!important}\n  .mu a{color:#c3cad8!important}\n  .btn a{color:#ffffff!important}\n}\n</style></head>\n<body class=\"bg\" dir=\"rtl\" style=\"margin:0;padding:0;background:#f1f3f7\">\n<div style=\"display:none;max-height:0;overflow:hidden;opacity:0;color:transparent\">עוד צעד אחד: אישור ההרשמה למגזין לוחית</div>\n<table role=\"presentation\" width=\"100%\" dir=\"rtl\" class=\"bg\" style=\"background:#f1f3f7\"><tr><td align=\"center\" style=\"padding:28px 12px\">\n<table role=\"presentation\" width=\"600\" dir=\"rtl\" style=\"width:100%;max-width:600px\">\n  <tr><td class=\"card\" dir=\"rtl\" align=\"right\" style=\"background:#ffffff;border-radius:16px;border-top:5px solid #ffc400;overflow:hidden\">\n    <table role=\"presentation\" width=\"100%\" dir=\"rtl\">\n      <tr><td dir=\"rtl\" align=\"right\" class=\"ff px\" style=\"text-align:right;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;padding:24px 36px 4px\" ><table role=\"presentation\" dir=\"rtl\"><tr><td dir=\"rtl\" align=\"right\" style=\"padding-left:12px\"><a href=\"https://luchit.app/\"><img src=\"https://luchit.app/icon-512.png\" width=\"48\" height=\"48\" alt=\"לוחית\" style=\"display:block;border:0;border-radius:11px\"></a></td><td dir=\"rtl\" align=\"right\" style=\"font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif\"><a href=\"https://luchit.app/\" class=\"tx\" style=\"text-decoration:none;color:#151a24;font-size:22px;font-weight:800;line-height:1.1\">לוחית</a><div class=\"mu\" style=\"color:#5d6676;font-size:13px;margin-top:3px\">בדיקת רכב לפי מספר רישוי</div></td></tr></table></td></tr>\n      <tr><td dir=\"rtl\" align=\"right\" class=\"ff px\" style=\"text-align:right;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;padding:18px 36px 34px\" ><h1 class=\"tx h1\" dir=\"rtl\" style=\"margin:0 0 14px;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;font-size:27px;line-height:1.3;color:#151a24;text-align:right\">עוד צעד אחד ואתם רשומים</h1><p class=\"tx\" dir=\"rtl\" style=\"margin:0 0 12px;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;font-size:16px;line-height:1.75;color:#151a24;text-align:right;\">ביקשתם לקבל את המגזין החודשי של לוחית (פרסומת). כדי לוודא שהכתובת שלכם, לחצו על הכפתור:</p><table role=\"presentation\" dir=\"rtl\" align=\"right\" class=\"btn\" style=\"margin:26px 0 6px\"><tr><td dir=\"rtl\" align=\"center\" style=\"background:#2457c5;border-radius:10px\"><a href=\"{{CONFIRM_URL}}\" style=\"display:inline-block;padding:15px 34px;color:#ffffff;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;font-weight:700;font-size:16px;text-decoration:none\">אישור הרשמה</a></td></tr></table><table role=\"presentation\" dir=\"rtl\" width=\"100%\" style=\"margin-top:22px\"><tr><td dir=\"rtl\" align=\"right\" class=\"tile\" style=\"background:#f5f7fa;border-radius:10px;padding:12px 14px;text-align:right;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif\"><table role=\"presentation\" dir=\"rtl\"><tr><td dir=\"rtl\" align=\"right\" valign=\"top\" style=\"font-size:20px;line-height:1.3;padding-left:12px\">📊</td><td dir=\"rtl\" align=\"right\" class=\"tx\" style=\"font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;color:#151a24;font-size:15px;line-height:1.6;text-align:right\"><b>סיכום חודשי של שוק הרכב</b><br><span class=\"mu\" style=\"color:#5d6676;font-size:14px\">מגמות, דגמים ונתונים ממשרד התחבורה, בעברית פשוטה.</span></td></tr></table></td></tr><tr><td style=\"height:8px;line-height:8px;font-size:0\">&nbsp;</td></tr><tr><td dir=\"rtl\" align=\"right\" class=\"tile\" style=\"background:#f5f7fa;border-radius:10px;padding:12px 14px;text-align:right;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif\"><table role=\"presentation\" dir=\"rtl\"><tr><td dir=\"rtl\" align=\"right\" valign=\"top\" style=\"font-size:20px;line-height:1.3;padding-left:12px\">🔔</td><td dir=\"rtl\" align=\"right\" class=\"tx\" style=\"font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;color:#151a24;font-size:15px;line-height:1.6;text-align:right\"><b>פעם בחודש, לא יותר</b><br><span class=\"mu\" style=\"color:#5d6676;font-size:14px\">בלי ספאם. אפשר להסיר את עצמכם בלחיצה אחת בכל מייל.</span></td></tr></table></td></tr><tr><td style=\"height:8px;line-height:8px;font-size:0\">&nbsp;</td></tr></table><p class=\"mu\" dir=\"rtl\" style=\"margin:0;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;font-size:13px;line-height:1.7;color:#5d6676;text-align:right\">לא נרשמתם? אפשר להתעלם מהמייל, ולא נשלח לכם דבר.</p></td></tr>\n    </table>\n  </td></tr>\n  <tr><td dir=\"rtl\" align=\"right\" class=\"ff px mu\" style=\"text-align:right;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;padding:20px 36px 8px;color:#5d6676;font-size:12px;line-height:1.75\" ><div>לוחית, <bdi dir=\"ltr\">luchit.app</bdi> · <bdi dir=\"ltr\"><a href=\"mailto:support@luchit.app\" style=\"color:#5d6676\">support@luchit.app</a></bdi> · <a href=\"https://luchit.app/privacy.html\" style=\"color:#5d6676\">מדיניות פרטיות</a></div></td></tr>\n</table>\n</td></tr></table>\n</body></html>\n";
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
const redirect = v => new Response(null, { status: 302, headers: { location: `${ORIGIN}/magazine/?subscribed=${v}`, "cache-control": "no-store" } });
const EMAIL_RE = /^[^\s@]{1,64}@[^\s@.]+(\.[^\s@.]+)+$/;

const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
async function sign(env, email, exp, kind = "confirm") {   // kind keeps a magazine link from opening the business opt-in
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.CONFIRM_SECRET || env.BREVO_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64u(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${kind}|${email}|${exp}`)));
}
const eq = (a, b) => { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; };   // constant time
const brevo = (env, path, body) => fetch("https://api.brevo.com/v3" + path, { method: "POST", headers: { "api-key": env.BREVO_KEY, "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(body) });

const BIZ_TYPES = ["סוחר רכב", "מוסך או מרכז שירות", "שמאי רכב", "מכון בדיקה", "ליסינג או צי רכב", "מימון או ביטוח", "יבואן או יצרן", "עיתונות או מדיה", "אחר"];
const BIZ_INTERESTS = ["נתוני רכב מרוכזים (API)", "דוחות מגמות שוק", "שותפות שירות", "חסות או פרסום", "בדיקת צי רכב", "אחר"];
const PHONE_RE = /^[0-9+\-() ]{7,20}$/;
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const LIMITS = { ipHour: 5, toDay: 3, allDay: 150, leadDay: 40 };   // leadDay: business leads a day in all (CEO review 12.11.2026: each one is a Brevo contact and a mail to the owner)
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
async function slot(kind, id, ttl, env) {   // a counter in the edge cache: { n } under a keyed hash (HMAC with the Worker's secret, so an IP or e-mail cannot be found from the key by trying values), kept for ttl seconds from its first use
  const secret = env && (env.CONFIRM_SECRET || env.BREVO_KEY), msg = new TextEncoder().encode(`luchit-rl|${kind}|${id}`);
  const h = hex(secret ? await crypto.subtle.sign("HMAC", await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]), msg) : await crypto.subtle.digest("SHA-256", msg));
  return { key: new Request(`https://luchit.app/__rl/${kind}/${h}`), ttl };
}
async function count(c) { try { const r = await caches.default.match(c.key); return r ? (await r.json()).n || 0 : 0; } catch { return 0; } }
async function bump(c, n, ctx) {
  const p = caches.default.put(c.key, new Response(JSON.stringify({ n: n + 1 }), { headers: { "content-type": "application/json", "cache-control": `max-age=${c.ttl}` } })).catch(() => {});
  if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
}
const tooMany = () => json({ error: "rate" }, 429);
const ipOf = req => req.headers.get("cf-connecting-ip") || "none";

async function waitlist(req, env, ctx) {
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (req.headers.get("origin") !== ORIGIN) return json({ error: "forbidden" }, 403);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "type" }, 415);
  let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (b.website) return json({ ok: true });                         // honeypot
  if (b.consent !== true) return json({ error: "consent" }, 400);
  const s = (v, max) => String(v ?? "").trim().slice(0, max);
  const name = s(b.name, 80), company = s(b.company, 100), type = s(b.type, 40), interest = s(b.interest, 40), phone = s(b.phone, 20), notes = s(b.notes, 600);
  const email = s(b.email, 254).toLowerCase();
  if (name.length < 2 || company.length < 2) return json({ error: "fields" }, 400);
  if (!BIZ_TYPES.includes(type) || (interest && !BIZ_INTERESTS.includes(interest))) return json({ error: "choice" }, 400);
  if (!EMAIL_RE.test(email) || (phone && !PHONE_RE.test(phone))) return json({ error: "contact" }, 400);
  const ipc = await slot("lead-ip", ipOf(req), 3600, env), ipn = await count(ipc);
  if (ipn >= LIMITS.ipHour) return tooMany();
  const allc = await slot("lead-all", new Date().toISOString().slice(0, 10), 86400), alln = await count(allc);
  if (alln >= LIMITS.leadDay) return tooMany();   // per data centre, like the subscribe cap; the zone's WAF rate rule is the global one
  await Promise.all([bump(ipc, ipn, ctx), bump(allc, alln, ctx)]);

  // A new contact is created with the form's details. An existing one is never overwritten (the Origin check stops browsers only, so anyone
  // could otherwise rewrite a real lead's name or phone, or stamp a subscriber with business consent): it is only added to the business list,
  // and the details sent now reach the owner in the notification mail below, marked as not saved (24.10 ops review).
  const list = Number(env.BREVO_B2B_LIST_ID);
  let existing = false;
  const r = await brevo(env, "/contacts", { email, listIds: [list], updateEnabled: false,
    attributes: { FIRSTNAME: name, COMPANY_NAME: company, BUSINESS_TYPE: type, INTEREST: interest, PHONE: phone, NOTES: notes, SOURCE: "business" } });   // no CONSENT_AT: the form's box covers contact about this request only, not updates (Communications Law 30A;
  // strategy audit D12, 22.11.2026). Marketing consent is stamped only by the signed /api/confirm-b2b click.
  if (!r.ok) {
    const err = await r.json().catch(() => ({}));
    existing = r.status === 400 && err.code === "duplicate_parameter";
    const added = existing && (await brevo(env, `/contacts/lists/${list}/contacts/add`, { emails: [email] })).status < 500;
    if (!added) { console.log("brevo waitlist", r.status, "upstream error"); return json({ error: "upstream" }, 502); }
  }

  // best effort from here on: the lead is already saved
  try {
    await brevo(env, "/smtp/email", { sender: { name: "לוחית", email: "updates@luchit.app" }, to: [{ email: env.NOTIFY_TO || "luchit.app.service@gmail.com" }], replyTo: { email },
      subject: `ליד עסקי חדש: ${type}`,
      htmlContent: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.7"><b>פנייה חדשה מרשימת ההמתנה העסקית</b><br>${existing ? "<i>הכתובת כבר קיימת ב-Brevo: הפרטים כאן לא נשמרו שם ולא דרסו את הקיימים.</i><br>" : ""}שם: ${esc(name)}<br>עסק: ${esc(company)}<br>סוג: ${esc(type)}<br>עניין: ${esc(interest) || "לא צוין"}<br>אימייל: ${esc(email)}<br>טלפון: ${esc(phone) || "לא צוין"}<br>הודעה: ${esc(notes) || "ללא"}</div>` });
  } catch (e) { console.log("notify failed", String(e).slice(0, 200)); }
  if (!existing && env.GA_MEASUREMENT_ID && env.GA_API_SECRET) {   // a second form from an address already in Brevo is not a new lead on /live (audit 22.11)
    try {
      await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(env.GA_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(env.GA_API_SECRET)}`, { method: "POST",
        body: JSON.stringify({ client_id: crypto.randomUUID(), events: [{ name: "b2b_lead_submit", params: { business_type: type, interest: interest || "none" } }] }) });
    } catch (e) { console.log("ga failed", String(e).slice(0, 200)); }
  }
  return json({ ok: true });
}

/* dealer key (phase 1 of the dealer offer). The key carries no name and no address: {id: 8 random chars, plan: "dealer", exp: days since
   1970-01-01, v: 1}, Ed25519-signed; the app and the site check it offline with the public key. Kill switch: "biz_signup" in flags.json on
   the flags branch (read through the edge cache for 5 minutes; unreadable = off). */
const FLAGS_URL = "https://raw.githubusercontent.com/ddsabag/vehicle-app/flags/flags.json";
const BIZ_SIZES = ["1-5", "6-20", "21-100", "100+"];
async function bizOn() {
  try { const r = await fetch(FLAGS_URL, { cf: { cacheTtl: 300, cacheEverything: true } }); return r.ok && (await r.json()).biz_signup === true; } catch { return false; }
}
// lower-case letters only, the format the app and the site check (/^[a-z]{8}$/), and no digits, so /api/e never drops it as plate-like;
// no i, l or o: the id may be read out over the phone. 23 letters: bytes from 230 up are drawn again, so every letter is equally likely
const ID_ABC = "abcdefghjkmnpqrstuvwxyz";
export async function dealerKey(pkcs8b64, expDay) {
  let id = "";
  while (id.length < 8) for (const b of crypto.getRandomValues(new Uint8Array(16))) if (b < 230 && id.length < 8) id += ID_ABC[b % 23];
  const payload = b64u(new TextEncoder().encode(JSON.stringify({ id, plan: "dealer", exp: expDay, v: 1 })));
  const der = Uint8Array.from(atob(pkcs8b64.trim()), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "Ed25519" }, false, ["sign"]);
  const sig = b64u(await crypto.subtle.sign({ name: "Ed25519" }, key, new TextEncoder().encode("LD1." + payload)));
  return { id, key: `LD1.${payload}.${sig}` };
}
const KEY_HTML = (key, optin) => `<!doctype html><html lang="he" dir="rtl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>לוחית לעסקים</title></head>
<body dir="rtl" style="margin:0;padding:0;background:#f1f3f7"><table role="presentation" width="100%" dir="rtl" style="background:#f1f3f7"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="600" dir="rtl" style="width:100%;max-width:600px;background:#ffffff;border-radius:16px;border-top:5px solid #ffc400"><tr><td dir="rtl" align="right" style="padding:28px 32px;font-family:Assistant,'Segoe UI',Arial,Helvetica,sans-serif;color:#151a24;font-size:16px;line-height:1.75;text-align:right">
<div style="font-size:22px;font-weight:800;margin-bottom:6px">לוחית לעסקים</div>
<p style="margin:0 0 14px">זה קוד העסק שלכם. הוא פותח את כלי העסקים באתר ובאפליקציה. בתקופת הבטא הכלים חינם. לפני שנפתח תשלום נודיע לכם במייל, והכלים יישארו חינם עוד חודש מיום ההודעה. שום דבר לא יחויב אוטומטית.</p>
<div dir="ltr" style="font-family:Consolas,Menlo,monospace;font-size:14px;background:#f1f3f7;border-radius:10px;padding:14px;word-break:break-all;text-align:left">${esc(key)}</div>
<p style="margin:16px 0 6px"><b>שלושה צעדים:</b></p>
<ol style="margin:0 0 14px;padding-right:20px"><li>מעתיקים את הקוד.</li><li>בלוחית, בהגדרות, בוחרים "קוד עסק".</li><li>מדביקים, ומופיע "קוד העסק פעיל".</li></ol>
<p style="margin:0 0 6px">אפשר להשתמש בקוד בכמה מכשירים של העסק. לא רוצים להמשיך? לא צריך לעשות כלום, ולא נחייב אתכם. לביטול מיידי או לכל שאלה: <a href="mailto:support@luchit.app" style="color:#2457c5">support@luchit.app</a>.</p>
${optin ? `<p style="margin:16px 0 6px">ביקשתם לקבל גם עדכונים לעסקים. כדי לאשר, לחצו כאן: <a href="${esc(optin)}" style="color:#2457c5;font-weight:700">אישור קבלת עדכונים</a>. בלי אישור לא נשלח לכם עדכונים.</p>` : ""}
<p style="margin:14px 0 0;color:#5d6676;font-size:13px">קיבלתם את המייל הזה כי נרשמתם לתוכנית העסקים של לוחית באתר luchit.app/business. לא נרשמתם? אפשר להתעלם מהמייל.</p>
</td></tr></table></td></tr></table></body></html>`;

async function businessKey(req, env, ctx) {
  if (!(await bizOn())) return json({ error: "not found" }, 404);
  if (req.method !== "POST") return json({ error: "method" }, 405);
  if (req.headers.get("origin") !== ORIGIN) return json({ error: "forbidden" }, 403);
  if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "type" }, 415);
  let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
  if (b.website) return json({ ok: true });                         // honeypot
  if (b.consent !== true) return json({ error: "consent" }, 400);
  const s = (v, max) => String(v ?? "").trim().slice(0, max);
  const name = s(b.name, 80), company = s(b.company, 100), type = s(b.type, 40), size = s(b.size, 10), phone = s(b.phone, 20), notes = s(b.notes, 600);
  const email = s(b.email, 254).toLowerCase();
  if (name.length < 2 || company.length < 2) return json({ error: "fields" }, 400);
  if (!BIZ_TYPES.includes(type) || (size && !BIZ_SIZES.includes(size))) return json({ error: "choice" }, 400);
  if (!EMAIL_RE.test(email) || (phone && !PHONE_RE.test(phone))) return json({ error: "contact" }, 400);
  if (!env.BIZ_SIGNING_KEY) { console.log("business-key: no signing key"); return json({ error: "upstream" }, 502); }
  const ipc = await slot("key-ip", ipOf(req), 3600), ipn = await count(ipc);
  if (ipn >= LIMITS.ipHour) return tooMany();
  const toc = await slot("key-to", email, 86400), ton = await count(toc);
  if (ton >= LIMITS.toDay) { await bump(ipc, ipn, ctx); return json({ ok: true }); }   // the address already has its keys today: nothing new is sent
  const allc = await slot("key-all", new Date().toISOString().slice(0, 10), 86400), alln = await count(allc);
  if (alln >= LIMITS.leadDay) return tooMany();
  const until = /^\d{4}-\d{2}-\d{2}$/.test(env.BIZ_KEY_EXP || "") ? env.BIZ_KEY_EXP : "2027-06-30";   // a technical ceiling, not a promise (D13, Dudu 29.11.2026): no date in the mail; beta keys end through dealer_revoked
  const expDay = Math.floor(Date.parse(until + "T00:00:00Z") / 864e5);
  let k; try { k = await dealerKey(env.BIZ_SIGNING_KEY, expDay); } catch (e) { console.log("business-key: sign failed"); return json({ error: "upstream" }, 502); }

  // updates to the business are a separate, unticked opt-in (b.marketing, Communications Law 30A; strategy audit 22.11.2026): the key mail then
  // carries a signed link, and only that click puts the address on the business list with CONSENT_AT. The required box covers the key only.
  const xexp = Date.now() + TTL_MS;
  const optin = b.marketing === true ? `${ORIGIN}/api/confirm-b2b?e=${encodeURIComponent(email)}&x=${xexp}&t=${await sign(env, email, xexp, "b2b")}` : "";
  // the key mail first: a contact without a key would look signed up while it has nothing; on a mail failure the user is told to try again
  const mail = await brevo(env, "/smtp/email", { sender: { name: "לוחית לעסקים", email: "updates@luchit.app" }, to: [{ email }], replyTo: { email: "support@luchit.app" },
    subject: "קוד העסק שלכם בלוחית", htmlContent: KEY_HTML(k.key, optin) });
  if (!mail.ok) { console.log("brevo key mail", mail.status, "upstream error"); return json({ error: "upstream" }, 502); }
  await Promise.all([bump(ipc, ipn, ctx), bump(toc, ton, ctx), bump(allc, alln, ctx)]);

  let existing = false;
  // best effort from here on: the key is already with the user. A new contact gets the form's details; an existing one is only added to the list
  // (never overwritten, as in the waitlist). KEY_ID links the pseudonymous key id to the address in Brevo only.
  try {
    // no list and no CONSENT_AT here: the contact only links the key id to the address (support, cancelling a key)
    const r = await brevo(env, "/contacts", { email, updateEnabled: false,
      attributes: { FIRSTNAME: name, COMPANY_NAME: company, BUSINESS_TYPE: type, BUSINESS_SIZE: size, PHONE: phone, NOTES: notes, SOURCE: "dealer-key", KEY_ID: k.id } });
    if (!r.ok) {
      // the address is already in Brevo: its details are never overwritten, but the key id is appended to KEY_ID (comma list, newest last,
      // at most 10), so every key stays linked to its address for support, cancelling and the pilot read (strategy audit 22.11.2026, D17)
      existing = true;
      const at = "https://api.brevo.com/v3/contacts/" + encodeURIComponent(email), H = { "api-key": env.BREVO_KEY, "content-type": "application/json", accept: "application/json" };
      const g = await fetch(at, { headers: H }), old = g.ok ? String((await g.json()).attributes?.KEY_ID || "") : "";
      const ids = [...old.split(",").map(x => x.trim()).filter(x => /^[a-z]{8}$/.test(x)), k.id].slice(-10).join(",");
      await fetch(at, { method: "PUT", headers: H, body: JSON.stringify({ attributes: { KEY_ID: ids } }) });
    }
  } catch (e) { console.log("business-key contact failed", String(e).slice(0, 200)); }
  try {   // the owner hears of each sign-up, as with the waitlist (the key itself is not in this mail)
    await brevo(env, "/smtp/email", { sender: { name: "לוחית", email: "updates@luchit.app" }, to: [{ email: env.NOTIFY_TO || "luchit.app.service@gmail.com" }], replyTo: { email },
      subject: `קוד עסק חדש: ${type}`,
      htmlContent: `<div dir="rtl" style="font-family:Arial,sans-serif;line-height:1.7"><b>הרשמה חדשה לתוכנית העסקים (קוד נשלח)</b><br>${existing ? "<i>הכתובת כבר קיימת ב-Brevo: הפרטים כאן לא נשמרו שם ולא דרסו את הקיימים.</i><br>" : ""}שם: ${esc(name)}<br>עסק: ${esc(company)}<br>סוג: ${esc(type)}<br>גודל: ${esc(size) || "לא צוין"}<br>אימייל: ${esc(email)}<br>טלפון: ${esc(phone) || "לא צוין"}<br>מזהה הקוד: ${esc(k.id)}<br>הודעה: ${esc(notes) || "ללא"}</div>` });
  } catch (e) { console.log("notify failed", String(e).slice(0, 200)); }
  if (env.GA_MEASUREMENT_ID && env.GA_API_SECRET) {
    try {
      await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(env.GA_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(env.GA_API_SECRET)}`, { method: "POST",
        body: JSON.stringify({ client_id: crypto.randomUUID(), events: [{ name: "biz_key_issued", params: { business_type: type } }] }) });
    } catch (e) { console.log("ga failed", String(e).slice(0, 200)); }
  }
  return json({ ok: true });
}

/* web usage events (index.html track() on the site): forwarded to the GA4 web stream. Only listed event names, short text or number params,
   nothing that looks like a plate or an email; no IP or user agent is passed on. Without GA_MEASUREMENT_ID/GA_API_SECRET it answers 204 and does nothing. */
const WEB_EVENTS = new Set(["storage_lost", "car_lookup", "search_no_result", "share", "share_open", "shared_next_check", "tab_view", "compare_open", "link_landing", "web_visit", "web_hint_click", "web_install_prompt", "web_install_click",
  "link_out", "checklist_pdf", "simple_view", "market_open", "demo_open", "lookup_failed", "lookup_timeout", "lookup_slow", "lookup_auto_retry", "settlement_shown", "buy_step_done", "calendar_reminder_shown", "calendar_reminder_click", "exp_expose",
  "upgrade_open", "buy_card_open", "camera_scan", "lookup_abort", "lookup_from_cache", "car_save", "car_unsave", "voice_search", "bulk_check", "zombie_shown", "simple_more", "alerts_toggle", "alert_kind", "doc_add", "doc_exp", "doc_scan", "trial_start", "trial_end_shown", "upgrade_purchase_start", "user_screenshot", "link_open", "lookup_repeat", "car_nick", "svc_add", "svc_cal", "svc_line_open", "check_open", "js_error",
  "mine_set", "mine_unset", "road_docs", "history_pdf", "nav", "cars_mode", "alert_item", "home_sheet", "home_open", "file_cta_shown", "buy_stage", "transfer_check", "transfer_link", "seller_msg", "km_check", "match_check", "ask_gauge", "cf_doc_tap", "cf_doc_cancel", "inspect_fake_door", "inspect_fake_door_view", "plate_try"]);
/* automated browsers are not users. By name: the same list as BOT_UA in index.html (test.mjs checks that nothing there is missing here), with Meta's
   link readers (externalhit, meta-external, facebookcatalog), which passed both lists until 24.12.2026: one that runs the page's scripts counted as
   a visit. By network: AS32934 is Meta's servers, the one its own documentation names for these readers, so one that hides its name is not a
   visit either. By place: every such reader found among a week of page loads (18-24.12.2026) came by a Facebook link and from outside Israel,
   and next to no person does, so a visit from Facebook or Instagram counts only from here. A person who taps the link inside Facebook, Instagram
   or WhatsApp comes from their own mobile or home network and is counted. The network and the country are read to decide this and go nowhere */
const NOT_PEOPLE_UA = /(?:^|[^a-z])bot\b|[a-z]bot\/|crawl|spider|slurp|lighthouse|headlesschrome|pagespeed|inspectiontool|adsbot|storebot|googleother|pagerenderer|externalhit|meta-external|facebookcatalog/i;
const META_SERVERS = 32934;
const FB_LINK = new Set(["facebook", "instagram"]);
const abroad = cf => { const c = String((cf && cf.country) || ""); return /^[A-Z]{2}$/.test(c) && !["IL", "PS", "XX"].includes(c); };   // PS: some lines in and near Jerusalem; XX: Cloudflare does not know
const MAX_PARAMS = 12;   // a car check carries nine of its own, and the page adds src and camp (it was 10: the last one of a campaign visit's check was lost)
async function webEvent(req, env) {
  if (req.method !== "POST" || req.headers.get("origin") !== ORIGIN) return new Response(null, { status: 204 });
  if (NOT_PEOPLE_UA.test(req.headers.get("user-agent") || "") || Number(req.cf && req.cf.asn) === META_SERVERS) return new Response(null, { status: 204 });
  const sfs = req.headers.get("sec-fetch-site"); if (sfs && sfs !== "same-origin") return new Response(null, { status: 204 });   // browsers set it; a cross-site page cannot fake it
  if (!env.GA_MEASUREMENT_ID || !env.GA_API_SECRET) return new Response(null, { status: 204 });
  if (Number(req.headers.get("content-length") || 0) > 4096) return new Response(null, { status: 204 });
  let b; try { b = JSON.parse((await req.text()).slice(0, 2000)); } catch { return new Response(null, { status: 204 }); }
  if (!b || !WEB_EVENTS.has(b.n)) return new Response(null, { status: 204 });
  const params = { engagement_time_msec: 1 };
  for (const [k, v] of Object.entries(b.p || {}).slice(0, MAX_PARAMS)) {
    if (!/^[a-z_]{1,24}$/.test(k)) continue;
    if (typeof v === "number" && isFinite(v) && Math.abs(v) < 10000) params[k] = v;      // counts and flags only; a plate-sized number is dropped
    else if (typeof v === "boolean") params[k] = v ? 1 : 0;
    // digits of any script count (\p{Nd}: Arabic-Indic, full-width and the rest), so a plate typed in another digit set is dropped too
    else if (typeof v === "string" && !/@/.test(v) && v.replace(/\P{Nd}/gu, "").length < 5) params[k] = v.slice(0, 40);
  }
  if (FB_LINK.has(params.src) && abroad(req.cf)) return new Response(null, { status: 204 });
  // the kind of phone in one word, android, ios or other: read here from the browser's own name, which itself is not passed on. The page's own
  // "ios" stays (an iPad calls itself a Mac)
  const ua = req.headers.get("user-agent") || "";
  if (params.os !== "ios") params.os = /android/i.test(ua) ? "android" : /iphone|ipad|ipod/i.test(ua) ? "ios" : "other";
  const cid = /^\d{1,10}\.\d{1,10}$/.test(String(b.cid)) ? b.cid : crypto.randomUUID();
  try {
    await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(env.GA_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(env.GA_API_SECRET)}`,
      { method: "POST", body: JSON.stringify({ client_id: cid, events: [{ name: b.n, params }] }) });
  } catch (e) { console.log("ga failed", String(e).slice(0, 200)); }
  return new Response(null, { status: 204 });
}

/* can this Worker still sign people up? The key lives only here, and the daily check asked for an expired link, which is answered before Brevo is ever
   asked: a cancelled key would have been noticed only by whoever tried to sign up (full check 24.12.2026). One word, no detail of the account:
   ok; refused = the key is not taken; off = Brevo switched the account's sending off; list = one of the two lists is gone; unreachable = no answer.
   A clear answer is held for 10 minutes in the edge cache, so calls cannot be used to press Brevo; "unreachable" is not held, the caller tries again. */
async function mailHealth(env) {
  const ask = path => fetch("https://api.brevo.com/v3" + path, { headers: { "api-key": env.BREVO_KEY || "", accept: "application/json" }, signal: AbortSignal.timeout(8000) });
  try {
    const [a, ...lists] = await Promise.all(["/account", "/contacts/lists/" + Number(env.BREVO_LIST_ID), "/contacts/lists/" + Number(env.BREVO_B2B_LIST_ID)].map(ask));
    if ([a, ...lists].some(r => r.status === 401 || r.status === 403)) return "refused";
    if (lists.some(r => r.status === 400 || r.status === 404)) return "list";
    if (!a.ok || lists.some(r => !r.ok)) return "unreachable";
    return (await a.json()).relay?.enabled === false ? "off" : "ok";
  } catch { return "unreachable"; }
}
async function health(env, ctx) {
  const key = new Request(ORIGIN + "/__health/mail");
  try { const r = await caches.default.match(key); if (r) return json({ mail: await r.text() }); } catch { /* asked again below */ }
  const mail = await mailHealth(env);
  if (mail !== "unreachable") {
    const p = (async () => { try { await caches.default.put(key, new Response(mail, { headers: { "cache-control": "max-age=600" } })); } catch { /* the next call asks again */ } })();
    if (ctx && ctx.waitUntil) ctx.waitUntil(p); else await p;
  }
  return json({ mail });
}

const app = {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);

    if (url.pathname === "/api/e") return webEvent(req, env);
    if (url.pathname === "/api/health" && req.method === "GET") return health(env, ctx);

    if (url.pathname === "/api/confirm" && req.method === "GET") {
      const email = (url.searchParams.get("e") || "").toLowerCase(), exp = Number(url.searchParams.get("x")), t = url.searchParams.get("t") || "";
      if (!EMAIL_RE.test(email) || !(exp > Date.now()) || !eq(t, await sign(env, email, exp))) return redirect("expired");
      const r = await brevo(env, "/contacts", { email, listIds: [Number(env.BREVO_LIST_ID)], updateEnabled: true, attributes: { SOURCE: "magazine", CONSENT_AT: new Date().toISOString() } });
      if (!r.ok) { console.log("brevo contacts", r.status, "upstream error"); return redirect("error"); }
      // counted on /live as magazine subscribers, once per person: Brevo answers 201 when it creates the contact and 204 when a second click
      // (or a mail scanner opening the link first) only updates it; no email or id is sent
      if (r.status === 201 && env.GA_MEASUREMENT_ID && env.GA_API_SECRET) {
        try {
          await fetch(`https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(env.GA_MEASUREMENT_ID)}&api_secret=${encodeURIComponent(env.GA_API_SECRET)}`, { method: "POST",
            body: JSON.stringify({ client_id: crypto.randomUUID(), events: [{ name: "newsletter_confirm", params: { engagement_time_msec: 1 } }] }) });
        } catch (e) { console.log("ga failed", String(e).slice(0, 200)); }
      }
      return redirect("1");
    }

    if (url.pathname === "/api/confirm-b2b" && req.method === "GET") {   // the business-updates opt-in link from the key mail
      const email = (url.searchParams.get("e") || "").toLowerCase(), exp = Number(url.searchParams.get("x")), t = url.searchParams.get("t") || "";
      const to = v => new Response(null, { status: 302, headers: { location: `${ORIGIN}/business/?updates=${v}`, "cache-control": "no-store" } });
      if (!EMAIL_RE.test(email) || !(exp > Date.now()) || !eq(t, await sign(env, email, exp, "b2b"))) return to("expired");
      // its own list, never the waitlist: waitlist leads gave no marketing consent, so updates must go to a list that holds only these clicks
      // (29.11.2026). Not set yet = the click is not stored and the page says it failed.
      const ulist = Number(env.BREVO_B2B_UPDATES_LIST_ID);
      if (!ulist || ulist === Number(env.BREVO_B2B_LIST_ID)) { console.log("confirm-b2b: BREVO_B2B_UPDATES_LIST_ID not set"); return to("error"); }
      const r = await brevo(env, "/contacts", { email, listIds: [ulist], updateEnabled: true, attributes: { CONSENT_AT: new Date().toISOString() } });
      if (!r.ok) { console.log("brevo contacts", r.status, "upstream error"); return to("error"); }
      return to("1");
    }

    if (url.pathname === "/api/waitlist") return waitlist(req, env, ctx);
    if (url.pathname === "/api/business-key") return businessKey(req, env, ctx);

    if (url.pathname !== "/api/subscribe") return json({ error: "not found" }, 404);
    if (req.method !== "POST") return json({ error: "method" }, 405);
    if (req.headers.get("origin") !== ORIGIN) return json({ error: "forbidden" }, 403);
    if (!(req.headers.get("content-type") || "").includes("application/json")) return json({ error: "type" }, 415);
    let b; try { b = await req.json(); } catch { return json({ error: "bad request" }, 400); }
    if (b.website) return json({ ok: true });                         // honeypot: bots fill it, answer success and do nothing
    if (b.consent !== true) return json({ error: "consent" }, 400);   // the unticked checkbox must have been ticked
    const email = String(b.email || "").trim().toLowerCase();
    if (email.length > 254 || !EMAIL_RE.test(email)) return json({ error: "email" }, 400);
    const ipc = await slot("sub-ip", ipOf(req), 3600, env), ipn = await count(ipc);
    if (ipn >= LIMITS.ipHour) return tooMany();
    const toc = await slot("sub-to", email, 86400, env), ton = await count(toc);
    if (ton >= LIMITS.toDay) { await bump(ipc, ipn, ctx); return json({ ok: true }); }   // the address already has its mails today: nothing new is sent
    const allc = await slot("sub-all", new Date().toISOString().slice(0, 10), 86400, env), alln = await count(allc);
    if (alln >= LIMITS.allDay) return tooMany();
    await Promise.all([bump(ipc, ipn, ctx), bump(toc, ton, ctx), bump(allc, alln, ctx)]);

    const exp = Date.now() + TTL_MS;
    const link = `${ORIGIN}/api/confirm?e=${encodeURIComponent(email)}&x=${exp}&t=${await sign(env, email, exp)}`;
    const r = await brevo(env, "/smtp/email", {
      sender: { name: "לוחית", email: "updates@luchit.app" }, replyTo: { email: "support@luchit.app" },   // support@ is read by a person (luchit-mail)
      to: [{ email }], subject: "אשרו את ההרשמה למגזין לוחית",
      htmlContent: CONFIRM_HTML.replaceAll("{{CONFIRM_URL}}", link.replaceAll("&", "&amp;")),
    });
    if (r.ok) return json({ ok: true });
    console.log("brevo smtp", r.status, "upstream error");
    return json({ error: "upstream" }, 502);
  },
};

export default {
  async fetch(req, env, ctx) {
    const r = await app.fetch(req, env, ctx);
    // which version answered (binding CF_VERSION_METADATA in wrangler.toml): the Workers deploy check waits for the new one
    if (env.CF_VERSION_METADATA?.id) try { r.headers.set("x-luchit-version", env.CF_VERSION_METADATA.id); } catch {}
    return r;
  },
};
