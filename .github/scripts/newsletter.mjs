// Creates (and optionally sends) the Brevo campaign for the newest monthly magazine issue (slug YYYY-MM).
// Env: BREVO_KEY, BREVO_LIST_ID; MODE = preview (default, writes out/newsletter.html) | draft (campaign saved in Brevo, not sent) | send
// A campaign is named "magazine-<slug>"; if one already exists the script stops, so a re-run never mails twice.
// Through the alert router: a draft rings by day (nl:draft:<slug>), since only Dudu presses Send in Brevo, and the router's daily job closes it once
// Brevo no longer holds it as a draft. A newsletter that went out by itself (nl:sent:<slug>) is a line of the morning message.
import fs from "node:fs";
import { msg } from "./tg-text.mjs";
import { opening } from "./magazine-style.mjs";
const MODE = process.env.MODE || "preview", KEY = process.env.BREVO_KEY, LIST = Number(process.env.BREVO_LIST_ID);
const posts = JSON.parse(fs.readFileSync("magazine/posts.json", "utf8"));
const post = posts.find(p => /^\d{4}-\d{2}$/.test(p.slug)) || posts[0];   // the monthly issue (slug YYYY-MM); a weekly data article can be newer
// the campaign tag: the site keeps a topic of [a-z0-9_] and /api/e drops any text with 5 digits or more, so "2026-11" (cleaned to 202611)
// never reached GA4 (audit 22.11.2026). "mag_nov26" keeps the month with 2 digits.
const MON = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const camp = (m => m ? `mag_${MON[+m[2] - 1]}${m[1].slice(2)}` : String(post.slug).toLowerCase().replace(/[^a-z0-9_]/g, "").replace(/\d{5,}/g, "").slice(0, 24) || "mag")(/^(\d{4})-(\d{2})$/.exec(post.slug));
if (!post) { console.log("no posts"); process.exit(0); }
const esc = t => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const lead = opening(post.lead, 280);
// the issue's subject line and preheader, for marketing (distribution plan, 23.11.2026): from the article's title and dek (its lead) unless
// posts.json gives the issue its own "subject" / "preheader"; the Brevo subject keeps its "פרסומת:" prefix
const issue = { subject: post.subject || post.title, preheader: opening(post.preheader || post.dek || lead, 110) };   // the inbox shows it beside the subject: a whole sentence, not one cut in the middle of a word
const html = fs.readFileSync("email/newsletter.html", "utf8")
  .replace(/<meta name="robots"[^>]*>/, "")
  .replaceAll("[[PREHEADER]]", esc(issue.preheader))
  .replaceAll("[[MONTH]]", esc(post.month))
  .replaceAll("[[TITLE]]", esc(post.title))
  .replaceAll("[[LEAD]]", esc(lead))
  .replaceAll("[[PLAY_URL]]", `https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&referrer=${encodeURIComponent(`utm_source=newsletter&utm_medium=email&utm_campaign=${camp}`)}`)
  .replaceAll("[[URL]]", `https://luchit.app/magazine/${post.slug}/?utm_source=newsletter&utm_medium=email&utm_campaign=${camp}`)
  // the logo and "luchit.app" in the text lead to the home page: tagged too, so the dashboard counts those visits under the newsletter
  .replaceAll('href="https://luchit.app/"', `href="https://luchit.app/?utm_source=newsletter&amp;utm_medium=email&amp;utm_campaign=${camp}"`);
fs.mkdirSync("out", { recursive: true }); fs.writeFileSync("out/newsletter.html", html);
fs.writeFileSync("out/newsletter.json", JSON.stringify({ slug: post.slug, ...issue }, null, 1));
console.log(`rendered newsletter for ${post.slug}: ${post.title}\nsubject: ${issue.subject}\npreheader: ${issue.preheader}`);
if (MODE === "preview") process.exit(0);
// an issue older than 3 days is never mailed by a run that was not asked for it: an unrelated edit to posts.json started a push run on
// 29.11.2026 that drafted the October issue 23 days late. A hand run (FORCE=1) still can.
const ageDays = (Date.now() - Date.parse(post.date + "T00:00:00Z")) / 864e5;
if (!(ageDays <= 3) && process.env.FORCE !== "1") {
  console.log(`${post.slug} came out ${post.date}, more than 3 days ago: no campaign (FORCE=1 to make one anyway)`);
  process.exit(0);
}
if (!KEY || !LIST) { console.error("BREVO_KEY / BREVO_LIST_ID missing"); process.exit(1); }

const api = (path, init = {}) => fetch("https://api.brevo.com/v3" + path, { ...init, headers: { "api-key": KEY, "content-type": "application/json", accept: "application/json", ...(init.headers || {}) } });
const name = `magazine-${post.slug}`;
const list = await (await api("/emailCampaigns?limit=50&sort=desc")).json();
if ((list.campaigns || []).some(c => c.name === name)) { console.log("campaign already exists, nothing to do"); process.exit(0); }
const r = await api("/emailCampaigns", { method: "POST", body: JSON.stringify({
  name, subject: `פרסומת: ${issue.subject}`, sender: { name: "לוחית", email: "updates@luchit.app" }, replyTo: "support@luchit.app",   // a reply reaches a person (luchit-mail); updates@ only sends
  htmlContent: html, recipients: { listIds: [LIST] } }) });
const j = await r.json(); if (!r.ok) { console.error("create failed", r.status, JSON.stringify(j).slice(0, 300)); process.exit(1); }
console.log("campaign created", j.id);
if (MODE === "send") {
  const s = await api(`/emailCampaigns/${j.id}/sendNow`, { method: "POST" });
  if (!s.ok) { console.error("send failed", s.status, (await s.text()).slice(0, 300)); process.exit(1); }
  console.log("sent");
  await tell("summary", `nl:sent:${post.slug}`, msg({ kind: "done", area: "marketing", title: `הניוזלטר של ${esc(post.month)} נשלח לרשימה`, text: esc(post.title) }), "");
} else {
  console.log("left as a draft in Brevo: review it there and press Send");
  await tell("day", `nl:draft:${post.slug}`, msg({ kind: "today", area: "marketing", title: `טיוטת הניוזלטר של ${esc(post.month)} מחכה לך`, text: esc(post.title), what: `ב-Brevo, Campaigns, לפתוח את ${esc(name)}, לקרוא וללחוץ Send.` }));
}

async function telegram(text, silent = false){
  const e = process.env;
  try {
    const r = await fetch(`https://api.telegram.org/bot${e.TELEGRAM_BOT_TOKEN}/sendMessage`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ chat_id: e.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true, disable_notification: silent }), signal: AbortSignal.timeout(20000) });
    console.log("telegram " + r.status); return r.ok;
  } catch (x) { console.log("telegram failed " + x.message); return false; }
}
// text is HTML (tg-text.mjs msg); level summary: it went out (✅, quiet), day: a draft that waits for Dudu
async function tell(level, key, text, link = "https://app.brevo.com/"){
  const silent = level === "summary";
  if (!process.env.TELEGRAM_BOT_TOKEN || !process.env.TELEGRAM_CHAT_ID) { console.log("no Telegram credentials:\n" + text); return; }
  let router = null; try { router = await import("./alert.mjs"); } catch {}
  const legacy = () => telegram(text, silent);
  if (router) await router.alert(level, key, text, link, { today: silent ? "silent" : "loud", legacy });
  else await legacy();
}
