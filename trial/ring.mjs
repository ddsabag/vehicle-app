// Every new alert rings once in a trial, and then closes: the bots' own commands, in the order and with the settings of their workflows, inside
// world.mjs. node ring.mjs <repo> [only]      WORLD_BASE=fake (default) | real
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const HERE = path.dirname(fileURLToPath(import.meta.url)), REPO = path.resolve(process.argv[2]), ONLY = (process.argv[3] || "").split(",").filter(Boolean), REAL = process.env.WORLD_BASE === "real";
const yml = f => fs.readFileSync(path.join(REPO, ".github/workflows", f), "utf8");
const KEYS = [...yml("alert-daily.yml").matchAll(/^\s+([A-Z0-9_]+)=\$\{\{ secrets\./gm)].map(m => m[1]);
const lines = p => fs.existsSync(p) ? fs.readFileSync(p, "utf8").trim().split("\n").filter(Boolean).map(l => JSON.parse(l)) : [];
let bad = 0; const rows = [];
class World {
  constructor(name, start) {
    this.name = name; this.dir = fs.mkdtempSync(path.join(os.tmpdir(), "ring-")); this.log = "";
    const t = Date.parse(start), hb = { daily: "x", dailyAt: new Date(t - 20 * 36e5).toISOString(), summaryAt: new Date(t - 864e5).toISOString(), tgOkAt: new Date(t - 864e5).toISOString() };
    fs.writeFileSync(path.join(this.dir, "branch-alert-state-state.json"), JSON.stringify({ v: 1, items: {}, hb, log: [] }));
    fs.writeFileSync(path.join(this.dir, "branch-flashes-flashes.json"), "[]");
  }
  state() { return JSON.parse(fs.readFileSync(path.join(this.dir, "branch-alert-state-state.json"), "utf8")); }
  open() { return Object.entries(this.state().items).filter(([, i]) => i.open).map(([k]) => k).sort(); }
  sent() { return lines(path.join(this.dir, "outbox.jsonl")); }
  node(at, plant, args, env = {}) {
    const had = this.sent().length, out = path.join(this.dir, "out-" + Math.random().toString(36).slice(2));
    fs.writeFileSync(out, "");
    const base = { PATH: process.env.PATH, HOME: process.env.HOME, HTTPS_PROXY: process.env.HTTPS_PROXY || "", NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY || "", NODE_EXTRA_CA_CERTS: process.env.NODE_EXTRA_CA_CERTS || "",
      GITHUB_REPOSITORY: "ddsabag/vehicle-app", GITHUB_SERVER_URL: "https://github.com", GITHUB_RUN_ID: process.env.GITHUB_RUN_ID || "1", GITHUB_TOKEN: process.env.GITHUB_TOKEN || "t", TELEGRAM_BOT_TOKEN: "trial", TELEGRAM_CHAT_ID: "1",
      ALERT_ROUTE: "all", GITHUB_OUTPUT: out, WORLD_DIR: this.dir, WORLD_REPO: REPO, WORLD: JSON.stringify(plant || {}), WORLD_NOW: at, WORLD_BASE: process.env.WORLD_BASE || "fake",
      WORLD_BREVO: process.env.WORLD_BREVO || "", WORLD_LIST: process.env.WORLD_LIST || "", WORLD_LIST2: process.env.WORLD_LIST2 || "" };
    const r = spawnSync("node", ["--import", path.join(HERE, "world.mjs"), ...args], { cwd: REPO, encoding: "utf8", env: { ...base, ...env }, timeout: 240000 });
    this.log += `\n--- ${at} node ${args.join(" ")} -> ${r.status}\n${r.stdout}${r.stderr}`;
    return { code: r.status, out: r.stdout + r.stderr, outputs: fs.readFileSync(out, "utf8"), new: this.sent().slice(had) };
  }
  // Site smoke test, part infra: check and hand over, then send (the fallback step's command, which sends exactly what was handed over)
  site(at, plant) {
    const keys = { CF_API_TOKEN: process.env.CF_API_TOKEN || "t", CF_ACCOUNT_ID: process.env.CF_ACCOUNT_ID || "a", BREVO_API_KEY: process.env.WORLD_BREVO || "k", CLOUDFLARE_API_TOKEN: process.env.CLOUDFLARE_API_TOKEN || "Ab1_".repeat(10) };
    const a = this.node(at, plant, [".github/scripts/infra-watch.mjs"], { INFRA_HANDOFF: "1", STALE_BRANCHES: "no", ...keys });
    const rep = /^report=(.*)$/m.exec(a.outputs)?.[1];
    if (!rep) return a;
    const b = this.node(at, plant, [".github/scripts/infra-watch.mjs"], { INFRA_REPORT: rep });
    return { code: b.code, out: a.out + b.out, new: [...a.new, ...b.new], key: JSON.parse(rep).key };
  }
  daily(at, plant) { return this.node(at, plant, [".github/scripts/alert.mjs", "daily"], { GITHUB_EVENT_NAME: "schedule", ALERT_UPTIME_URL: "https://luchit-uptime.example.workers.dev" }); }
  summary(day) { return this.node(day + "T07:20:00Z", {}, [".github/scripts/alert.mjs", "mark-summary"]); }   // the Sunday summary went out
  secrets(at, gone = []) { return this.node(at, {}, [".github/scripts/secrets-check.mjs"], { SECRETS_SET: KEYS.map(k => `${k}=${!gone.includes(k)}`).join("\n") }); }
}
if (REAL) {   // two lists that exist, for a healthy sign-up service; never printed
  const l = (await (await fetch("https://api.brevo.com/v3/contacts/lists?limit=10", { headers: { "api-key": process.env.WORLD_BREVO } })).json()).lists || [];
  if (!l.length) { console.log("Brevo's lists could not be read"); process.exit(1); }
  process.env.WORLD_LIST = String(l[0].id); process.env.WORLD_LIST2 = String((l[1] || l[0]).id);
}
const show = m => `${m.silent ? "שקט" : "מצלצל"} | ${m.text.replace(/<[^>]*>/g, "").replace(/\n/g, " ⏎ ")}`;
function step(w, what, r, want) {
  const got = r.new, fails = [];
  if (want.n !== undefined && got.length !== want.n) fails.push(`${got.length} messages, wanted ${want.n}`);
  if (want.text && !got.some(m => want.text.test(m.text))) fails.push("no message with " + want.text);
  if (want.rings !== undefined && got.filter(m => !m.silent).length !== want.rings) fails.push(`${got.filter(m => !m.silent).length} rings, wanted ${want.rings}`);
  if (want.loud !== undefined && got.length && got[got.length - 1].silent === want.loud) fails.push(want.loud ? "it was silent" : "it rang");
  if (want.open && w.open().join() !== want.open.join()) fails.push(`open: ${w.open().join() || "nothing"}, wanted ${want.open.join() || "nothing"}`);
  if (want.code !== undefined && r.code !== want.code) fails.push(`exit ${r.code}, wanted ${want.code}`);
  if (fails.length) bad++;
  rows.push({ world: w.name, what, ok: !fails.length, fails, messages: got.map(show), open: w.open() });
  console.log(`${fails.length ? "FAIL" : "ok  "} ${w.name} · ${what}${fails.length ? "  <<< " + fails.join("; ") : ""}`);
  for (const m of got) console.log("       " + show(m));
  if (fails.length && process.env.VERBOSE) console.log(w.log.slice(-3000));
}
const D = n => `2026-12-${String(n).padStart(2, "0")}`, SITE = "T05:35:00Z", MORNING = "T06:10:00Z";
const run = (name, fn) => { if (!ONLY.length || ONLY.some(o => name.includes(o))) fn(new World(name, "2026-12-27T05:00:00Z")); };
const MAIL = { refused: /לא מקבל את המפתח/, off: /כיבה את שליחת המיילים/, list: /רשימה ב-Brevo/ };
for (const v of ["refused", "off", "list"]) run("mail-" + v, w => {
  step(w, "יום 1, הבדיקה היומית: " + v, w.site(D(27) + SITE, { mail: v }), { n: 1, text: MAIL[v], loud: true, open: ["infra:mail"], code: 0 });
  step(w, "יום 1, הבוקר", w.daily(D(27) + MORNING, { mail: v }), { open: ["infra:mail"] });
  w.summary(D(27)); step(w, "יום 2, עדיין שבור", w.site(D(28) + SITE, { mail: v }), { n: 1, text: /תזכורת/, loud: false, open: ["infra:mail"] });
  step(w, "יום 2, הצלצול של הבוקר", w.daily(D(28) + MORNING, {}), { text: /מה קרה בלילה/, rings: 1, open: ["infra:mail"] });
  step(w, "יום 3, תוקן", w.site(D(29) + SITE, {}), { n: 1, text: /חזר לתקין: .*שירות המיילים של ההרשמה/, loud: false, open: [] });
});
run("store-gone", w => {
  step(w, "יום 1: הדף בחנות איננו", w.site(D(27) + SITE, { store: "gone" }), { n: 1, text: /האפליקציה לא נמצאת ב-Google Play/, loud: true, open: ["infra:store"] });
  step(w, "יום 2, חזר", w.site(D(28) + SITE, {}), { n: 1, text: /חזר לתקין: .*דף האפליקציה/, loud: false, open: [] });
});
run("kv-over", w => {
  step(w, "יום 1: 90% מהמכסה", w.site(D(27) + SITE, { kv: 900 }), { n: 1, text: /האחסון ב-Cloudflare: 90%/, loud: false, open: ["infra:quota-kv"] });
  step(w, "יום 1, הבוקר: לא מצלצל", w.daily(D(27) + MORNING, {}), { rings: 0, open: ["infra:quota-kv"] }); w.summary(D(27));
  step(w, "יום 2, עדיין", w.site(D(28) + "T05:40:00Z", { kv: 900 }), { n: 0, open: ["infra:quota-kv"] });
  step(w, "יום 2, הבוקר: פתוח יותר מיממה", w.daily(D(28) + MORNING, {}), { text: /פתוח כבר יותר מיממה/, rings: 1, open: ["infra:quota-kv"] });
  step(w, "יום 3, ירד", w.site(D(29) + SITE, { kv: 300 }), { n: 1, text: /חזר לתקין: .*מכסת האחסון/, loud: false, open: [] });
});
run("repo-big", w => {
  step(w, "יום ראשון: 720 מגה", w.site(D(27) + SITE, { repo: 720 }), { n: 1, text: /720 מגה/, loud: false, open: ["infra-repo"] });
  w.daily(D(27) + MORNING, {}); w.summary(D(27));
  for (const d of [28, 29, 30, 31]) { step(w, `${d}.12, עדיין גדול`, w.site(D(d) + SITE, { repo: 720 }), { n: 0, open: ["infra-repo"] }); step(w, `${d}.12, הבוקר: לא מצלצל`, w.daily(D(d) + MORNING, {}), { rings: 0, open: ["infra-repo"] }); }
  step(w, "ביום ראשון הבא, עדיין גדול: פעם בשבוע", w.site("2027-01-03" + SITE, { repo: 730 }), { n: 1, text: /730 מגה/, loud: false, open: ["infra-repo"] });
  step(w, "4.1, קטן שוב", w.site("2027-01-04" + SITE, {}), { n: 1, text: /חזר לתקין: מאגר הקוד/, loud: false, open: [] });
});
for (const [v, plant, re] of [["mail", { mail: "unreachable" }, /המפתח של שירות ההרשמה/], ["mail-down", { mail: "down" }, /המפתח של שירות ההרשמה/], ["store", { store: "busy" }, /דף האפליקציה ב-Google Play/], ["repo", { repoRead: 1 }, /גודל מאגר הקוד/]]) run("read-" + v, w => {
  step(w, "יום 1: הנתון לא נקרא", w.site(D(27) + SITE, plant), { n: 1, text: re, loud: false, open: ["infra:read"] });
  step(w, "יום 2, נקרא", w.site(D(28) + SITE, {}), { n: 1, text: /חזר לתקין: .*לא הצליחה לקרוא/, loud: false, open: [] });
});
run("two-then-one", w => {
  step(w, "יום 1: גם המייל וגם החנות", w.site(D(27) + SITE, { mail: "refused", store: "gone" }), { n: 1, loud: true, open: ["infra:mail+store"] });
  step(w, "יום 2: המייל תוקן, החנות עוד לא", w.site(D(28) + SITE, { store: "gone" }), { text: /האפליקציה לא נמצאת/, loud: true, open: ["infra:mail+store", "infra:store"] });
  step(w, "יום 3: הכול תקין", w.site(D(29) + SITE, {}), { n: 1, text: /חזר/, loud: false, open: [] });
});
run("fault-and-read", w => {
  step(w, "יום 1: החנות איננה", w.site(D(27) + SITE, { store: "gone" }), { n: 1, loud: true, open: ["infra:store"] });
  w.daily(D(27) + MORNING, {});
  step(w, "יום 2: החנות חזרה, המאגר לא נקרא", w.site(D(28) + SITE, { repoRead: 1 }), { n: 1, loud: false, open: ["infra:read", "infra:store"] });
  step(w, "יום 3: הכול תקין", w.site(D(29) + SITE, {}), { n: 1, loud: false, open: [] });
});
// what the first release of 24.12 (PR 155, live) and the bot before it watch
for (const [v, plant, re, level] of [["edge-closed", { edge: "closed" }, /ייעצר/, "day"], ["edge-bare", { edge: "bare" }, /מנצלים/, "day"], ["edge-flexible", { edge: "flexible" }, /ההצפנה|מוצפן/, "critical"],
  ["quota-cf", { cf: 85000 }, /מכסת הבקשות היומית.*85%/, "day"], ["quota-brevo", { brevo: 260 }, /מכסת המיילים היומית.*86%/, "day"], ["confirm-down", { confirm: 1 }, /הרשמות חדשות לא מאושרות/, "critical"]]) run(v, w => {
  step(w, "יום 1", w.site(D(27) + SITE, plant), { n: 1, text: re, loud: level === "critical", code: 0 });
  step(w, "יום 1, הבוקר", w.daily(D(27) + MORNING, {}), {}); w.summary(D(27));
  const again = w.site(D(28) + "T05:40:00Z", plant); step(w, "יום 2, עדיין", again, level === "critical" ? { n: 1, text: /תזכורת/ } : { n: 0 });
  step(w, "יום 2, הבוקר: פתוח יותר מיממה, ולכן מצלצל", w.daily(D(28) + MORNING, {}), { rings: 1 });
  step(w, "יום 3, תוקן", w.site(D(29) + SITE, {}), { n: 1, text: /חזר לתקין/, loud: false, open: [] });
});
run("secrets", w => {
  step(w, "יום 1: המפתח של ארכיון הרכבים נמחק", w.secrets(D(27) + MORNING, ["HISTORY_TOKEN"]), { n: 1, text: /HISTORY_TOKEN/, loud: true, open: ["secrets:missing"], code: 0 });
  step(w, "יום 2, עדיין חסר", w.secrets(D(28) + MORNING, ["HISTORY_TOKEN"]), { n: 1, loud: true, open: ["secrets:missing"] });
  step(w, "יום 2, שוב באותו יום", w.secrets(D(28) + "T08:10:00Z", ["HISTORY_TOKEN"]), { n: 0, open: ["secrets:missing"] });
  step(w, "יום 3, הודבק", w.secrets(D(29) + MORNING), { n: 1, text: /טופל|חזר/, loud: false, open: [] });
  step(w, "שם נוסף הוסר מהרשימה", w.node(D(29) + MORNING, {}, [".github/scripts/secrets-check.mjs"], { SECRETS_SET: "BREVO_KEY=true" }), { n: 0, code: 1 });
});
fs.writeFileSync(process.env.RING_OUT || path.join(HERE, "ring.json"), JSON.stringify(rows, null, 1));
console.log(`\n${rows.length - bad} of ${rows.length} steps as they should be`);
process.exit(bad ? 1 : 0);
