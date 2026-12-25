// Is every key the bots need still set in the repository's settings? A missing one (deleted by mistake, or forgotten when the repository is restored)
// is a line in the log and a green run in seven workflows, so the Play checks, the app build or the posts would stop with nobody told (full check
// 24.12.2026). Alert daily hands over one line per key, NAME=true or NAME=false, never a value. A key that ended or was refused is not this check's:
// each bot tells that itself.
//   node secrets-check.mjs             env SECRETS_SET (the lines), DRY=1 prints only. Tells the router what is missing, and closes it once all are set
//   node secrets-check.mjs --selftest  offline: every key that any workflow uses is known here and handed over in alert-daily.yml
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
const KEY = "secrets:missing";
// what stops without it. "A|B": either one is enough
export const NEEDED = {
  "TELEGRAM_BOT_TOKEN": "ההתראות בטלגרם", "TELEGRAM_CHAT_ID": "ההתראות בטלגרם", "BREVO_KEY|BREVO_API_KEY": "ההתראות במייל",
  "ANTHROPIC_API_KEY": "הבוטים של Claude", "AI_CAP_USD": "הבוטים של Claude", "AI_GRANTS": "הבוטים של Claude",
  "GA_SERVICE_ACCOUNT_JSON": "המדידה ונתוני החיפוש", "GA_PROPERTY_ID": "המדידה", "PSI_API_KEY": "בדיקת מהירות האתר",
  "SHIP_SA_JSON": "השחרור ל-Google Play", "REVIEWS_SA_JSON": "הביקורות מ-Google Play",
  "KEYSTORE_B64": "בניית האפליקציה", "KEYSTORE_PASSWORD": "בניית האפליקציה", "KEY_ALIAS": "בניית האפליקציה", "GOOGLE_SERVICES_JSON_B64": "המדידה באפליקציה", "SERVICE_JSON_B64": "תפריט השירות באפליקציה",
  "CF_ACCOUNT_ID": "הקריאה מ-Cloudflare", "CF_API_TOKEN": "הקריאה מ-Cloudflare", "CLOUDFLARE_API_TOKEN": "העדכון של שרתי האתר",
  "HISTORY_TOKEN": "ארכיון הרכבים", "PAGES_ADMIN_TOKEN": "פרסום האתר", "GH_DISPATCH_TOKEN": "שעון הגיבוי",
  "IG_PUBLISH_TOKEN": "הפוסטים באינסטגרם", "META_PUBLISH_TOKEN": "הפוסטים בפייסבוק",
};
// used by a workflow and allowed to be empty: a second way that was never set up, or a name kept as a fallback of one above
export const OPTIONAL = ["PLAY_SERVICE_ACCOUNT_JSON", "EMAIL_TO", "SLACK_WEBHOOK_URL", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "SMTP_FROM"];

const readSet = text => new Map(String(text || "").split("\n").map(l => /^\s*([A-Z0-9_]+)=(true|false)\s*$/.exec(l)).filter(Boolean).map(m => [m[1], m[2] === "true"]));
// {gone: [names], dark: [names no line came for]}: a name without a line is an error of the workflow file, never read as "set"
export function verdict(text) {
  const set = readSet(text), gone = [], dark = [];
  for (const k of Object.keys(NEEDED)) { const names = k.split("|"); if (names.some(n => set.get(n))) continue; (names.some(n => set.has(n)) ? gone : dark).push(k); }
  return { gone, dark };
}
export const alertText = gone => {
  const stops = [...new Set(gone.map(k => NEEDED[k]))];
  return `🟠 לטיפול היום · בוטים\nמפתח שהבוטים צריכים חסר בהגדרות של GitHub: ${gone.map(k => k.split("|")[0]).join(", ")}\nבלעדיו לא עובד: ${stops.join(", ")}.\n👉 מה לעשות: לכתוב בשרשור "תפעול, בוטים ומייל", ויגיע הסבר איך להדביק אותו מחדש.`;
};

async function run(env = process.env, out = console.log, router = null) {
  const { gone, dark } = verdict(env.SECRETS_SET);
  if (dark.length) { out(`::error::no line for: ${dark.join(", ")} (the list in alert-daily.yml)`); return 1; }
  out(gone.length ? `missing: ${gone.join(", ")}` : `all ${Object.keys(NEEDED).length} keys are set`);
  if (env.DRY === "1") return 0;
  router ||= await import("./alert.mjs");
  const link = env.GITHUB_REPOSITORY ? `https://github.com/${env.GITHUB_REPOSITORY}/settings/secrets/actions` : "";
  if (gone.length) return (await router.alert("day", KEY, alertText(gone), link, { today: "loud", plain: true })).delivered ? 0 : 1;   // red when it could not be told: Failure alert reports the run
  await router.resolve([KEY]);
  return 0;
}

async function selftest() {
  let n = 0, bad = 0; const ok = (c, m) => { n++; if (!c) { bad++; console.log("FAIL " + m); } };
  const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "workflows"), used = new Set();
  for (const f of fs.readdirSync(dir)) for (const m of fs.readFileSync(path.join(dir, f), "utf8").matchAll(/secrets\.([A-Z0-9_]+)/g)) if (m[1] !== "GITHUB_TOKEN") used.add(m[1]);
  const known = [...Object.keys(NEEDED).flatMap(k => k.split("|")), ...OPTIONAL], daily = fs.readFileSync(path.join(dir, "alert-daily.yml"), "utf8");
  ok(new Set(known).size === known.length, "no key twice");
  for (const u of used) ok(known.includes(u), `${u} is used by a workflow and not known here: add it to NEEDED (what stops without it) or to OPTIONAL`);
  for (const k of known) ok(used.has(k), `${k} is known here and no workflow uses it`);
  const handed = [...daily.matchAll(/^\s+([A-Z0-9_]+)=\$\{\{ secrets\.([A-Z0-9_]+) != '' \}\}$/gm)];
  ok(handed.every(m => m[1] === m[2]) && handed.map(m => m[1]).sort().join() === known.filter(k => !OPTIONAL.includes(k)).sort().join(), "alert-daily.yml hands over exactly the keys that are needed: " + handed.map(m => m[1]).join());
  const all = (o = {}) => known.map(k => `  ${k}=${o[k] ?? !OPTIONAL.includes(k)}`).join("\n");
  ok(JSON.stringify(verdict(all())) === '{"gone":[],"dark":[]}', "everything set, the optional ones empty: nothing to tell");
  ok(verdict(all({ BREVO_KEY: false })).gone.length === 0 && verdict(all({ BREVO_KEY: false, BREVO_API_KEY: false })).gone.join() === "BREVO_KEY|BREVO_API_KEY", "either of two names is enough");
  ok(verdict(all({ KEYSTORE_B64: false, HISTORY_TOKEN: false })).gone.join() === "KEYSTORE_B64,HISTORY_TOKEN" && verdict("").dark.length === Object.keys(NEEDED).length, "what is missing is named; no lines at all is an error, not a pass");
  const t = alertText(["KEYSTORE_B64", "KEY_ALIAS", "BREVO_KEY|BREVO_API_KEY"]);
  ok(/KEYSTORE_B64, KEY_ALIAS, BREVO_KEY\n/.test(t) && /לא עובד: בניית האפליקציה, ההתראות במייל\./.test(t) && !/[—|]/.test(t), "the message: names, and each thing that stops once\n" + t);
  const calls = [], router = d => ({ alert: async (...a) => { calls.push(["alert", a[0], a[1]]); return { delivered: d }; }, resolve: async k => { calls.push(["resolve", ...k]); } }), quiet = () => {};
  ok(await run({ SECRETS_SET: all({ HISTORY_TOKEN: false }) }, quiet, router(true)) === 0 && await run({ SECRETS_SET: all({ HISTORY_TOKEN: false }) }, quiet, router(false)) === 1 && await run({ SECRETS_SET: all() }, quiet, router(true)) === 0
    && await run({ SECRETS_SET: "" }, quiet, router(true)) === 1 && await run({ SECRETS_SET: all({ HISTORY_TOKEN: false }), DRY: "1" }, quiet, router(true)) === 0, "exit codes");
  ok(JSON.stringify(calls) === JSON.stringify([["alert", "day", KEY], ["alert", "day", KEY], ["resolve", KEY]]), "told, not delivered, closed when all is set; a dry run and a broken list tell nothing " + JSON.stringify(calls));
  const { LABELS, rings } = await import("./alert.mjs"); ok(LABELS[KEY]?.ring === true && rings(KEY), "it rings: only Dudu can paste a key");
  console.log(bad ? `secrets-check selftest: ${bad} of ${n} checks FAILED` : `secrets-check selftest ok (${n} checks)`); return bad ? 1 : 0;
}
if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(process.argv.includes("--selftest") ? await selftest() : await run());
