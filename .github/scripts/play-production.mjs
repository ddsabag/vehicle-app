// Ship tail, Production part. Two commands, one rule: production only ever gets the build that is already on Alpha, and only after the
// owner's word.
//   promote (production.yml, run by hand: the owner's "פרסם" in the release thread, or Actions → Production → Run workflow): copies the
//     newest Alpha release (its build, name and Hebrew notes) to the production track as a staged rollout to 20% of users, and sends it for
//     review. The first production release goes to all users (Google allows no staged rollout for it; the countries are set once in Play
//     Console). Never a version that is not above the one on Production, never over a rollout that is still running.
//     FULL=1 (the owner asked for all users at once): the build goes to all users, no staged rollout and so no automatic halt; an older
//     rollout that is still running is replaced by it, and the same build running at a fraction goes to 100% now.
//     REPLACE=1 (the owner asked not to wait for the running rollout to reach 100%): a newer build starts at 20% in its place; those who
//     already have the older one keep it until the new one reaches them, and the completed release still serves everyone else.
//   auto (release-watch.yml, after the watch): nothing while Google still reviews the rollout (Play's release lifecycle state). Once it is
//     published: a crash or ANR that is NEW in its build (found by the watch after the rollout was sent) halts it at once; 48 hours after
//     it was first seen published with no such issue, it goes to 100%. The first look at it published sends one Telegram and starts the 48 h
//     (state.live in the watch's watch.json). A release sent to all users at once (FULL, or the first one) is followed through the review
//     the same way, and the first look at it published sends one Telegram; it has no halt and nothing to complete.
// Every write is checked against these rules before the request leaves the machine (track, build, status, fraction), and read back after
// the commit. When Play does not answer clearly, nothing is committed (fail closed). Each step sends one Telegram (alert.mjs).
// Node 20, node: builtins only. Commands:
//   node play-production.mjs gate      SHIP_TAIL, EVENT, REF, INPUT_MODE -> output mode (on|dry|off)
//   node play-production.mjs promote   SHIP_SA_JSON, MODE (on|dry), EVENT, RUN_URL, VERSION (optional: the version meant, e.g. 1.34), FULL (1 = all users),
//                                      REPLACE (1 = 20% now in place of an older rollout still running)
//   node play-production.mjs auto      SHIP_SA_JSON, MODE (on|dry), STATE (the watch's watch.json; mode on writes state.live back)
//   node play-production.mjs selftest  offline (mocked fetch, virtual clock)
import fs from "node:fs";
import crypto from "node:crypto";
import { jwt, Fail, playFail, gate, PKG, SECRET, TRACK as ALPHA, escH, whyHe } from "./play-alpha.mjs";
import { msg } from "./tg-text.mjs";

export const PROD = "production", FRACTION = 0.2, FULL_AFTER_H = 48;   // the only track written here, and the only first fraction
export const PERM_PROD = "Release to production, exclude devices, and use Play App Signing";
export const BUDGET_MS = 10 * 60000;
const PLAY = "https://androidpublisher.googleapis.com", TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const HOUR = 36e5, DAY = 24 * HOUR, KEEP_D = 30;

const IO = {
  env: process.env, fetch: (u, o) => fetch(u, o), now: () => Date.now(), sleep: ms => new Promise(r => setTimeout(r, ms)), deadline: 0, router: null,
  out: s => process.stdout.write(s + "\n"),
  output: (k, v) => { if (IO.env.GITHUB_OUTPUT) fs.appendFileSync(IO.env.GITHUB_OUTPUT, `${k}=${v}\n`); },
  summary: md => { if (IO.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(IO.env.GITHUB_STEP_SUMMARY, md + "\n"); },
  read: p => { try { return fs.readFileSync(p, "utf8"); } catch { return null; } }, write: (p, s) => fs.writeFileSync(p, s),
};
const J = s => { try { return JSON.parse(s); } catch { return null; } };
const note = s => IO.out("::notice::" + s);
const tag = s => crypto.createHash("sha1").update(String(s)).digest("hex").slice(0, 12).replace(/^\d/, "a");
const codes = r => (r?.versionCodes || []).map(String);
const top = r => Math.max(0, ...codes(r).map(Number).filter(Number.isFinite));
const vname = r => String(r?.name || "").match(/\d+\.\d+(?:\.\d+)?/)?.[0] || r?.name || String(top(r));   // Ship tail names a release "108 (1.32)"

// ---- gate: promote is a manual run only; on main it acts when mode=on and SHIP_TAIL allows; anywhere else it is dry ----
export function prodGate(env) {
  const g = gate({ ...env, REF: "refs/heads/main", INPUT_STEP: "play" }), notes = [...g.notes];
  if (g.mode === "off") return { mode: "off", notes };
  if (env.EVENT !== "workflow_dispatch") return { mode: "off", notes: [...notes, `event ${String(env.EVENT || "?").slice(0, 20)}: Production is never sent without a manual run`] };
  if (env.REF !== "refs/heads/main") return { mode: "dry", notes: [...notes, "not main: dry only"] };
  return { mode: g.mode, notes };
}

// ---- HTTP (Google's retry rule, as in play-alpha.mjs) ----
async function call(method, url, { headers = {}, body, timeout = 120000, cleanup = false, once = false } = {}) {
  for (let i = 0; ; i++) {
    const left = cleanup || !IO.deadline ? Infinity : IO.deadline - IO.now();
    if (left < 1000) return { status: 0, ok: false, text: "network: out of time" };
    let res;
    const c = new AbortController(), t = setTimeout(() => c.abort(), Math.min(cleanup ? 30000 : timeout, left));
    try {
      const r = await IO.fetch(url, { method, headers, body, signal: c.signal });
      res = { status: r.status, ok: r.ok, text: await r.text() };
    } catch (e) {
      const aborted = e?.name === "AbortError";
      res = { status: 0, ok: false, aborted, text: "network: " + (aborted ? "timeout" : String(e?.message || e).slice(0, 80)) };
    } finally { clearTimeout(t); }
    if ((res.status && res.status < 500 && res.status !== 429) || i === (cleanup ? 1 : 3) || (once && res.aborted)) return res;
    const wait = 2000 * 2 ** i;
    if (!cleanup && IO.deadline && IO.deadline - IO.now() < wait + 1000) return res;
    await IO.sleep(wait);
  }
}
async function accessToken(sa) {
  let assertion;
  try { assertion = jwt(sa, SCOPE, IO.now()); } catch { throw new Fail(`המפתח בסוד ${SECRET} לא תקין`, `ליצור מפתח JSON חדש לחשבון השירות ולהדביק אותו בשלמותו בסוד ${SECRET}`); }
  const r = await call("POST", TOKEN_URL, { headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString() });
  const t = r.ok && J(r.text)?.access_token;
  if (t) return t;
  if (r.status === 400 || r.status === 401) throw new Fail("Google לא קיבל את מפתח חשבון השירות (נמחק, בוטל או הודבק חלקית)", `ליצור מפתח JSON חדש לחשבון השירות ולהדביק אותו בסוד ${SECRET}`, r.status);
  throw new Fail(`ההתחברות ל-Google לא הצליחה (${r.status || "אין חיבור"})`, "להריץ שוב בעוד כמה דקות", r.status);
}

// ---- Play: the only calls, and the only bodies, this script can send ----
const APP = "/androidpublisher/v3/applications/[\\w.]+/edits";
const ALLOWED = [
  ["POST", new RegExp(`^${APP}$`)],                               // edits.insert
  ["GET", new RegExp(`^${APP}/[\\w-]+/tracks$`)],                 // edits.tracks.list
  ["PUT", new RegExp(`^${APP}/[\\w-]+/tracks/${PROD}$`)],         // edits.tracks.update, production only
  ["POST", new RegExp(`^${APP}/[\\w-]+:(validate|commit)$`)],     // edits.validate, edits.commit
  ["DELETE", new RegExp(`^${APP}/[\\w-]+$`)],                     // edits.delete
  ["GET", new RegExp(`^/androidpublisher/v3/applications/[\\w.]+/tracks/(${ALPHA}|${PROD})/releases$`)],   // tracks.releases.list (review state)
];
export function allowed(method, url, dry) {
  let u; try { u = new URL(url); } catch { return false; }
  const raw = url.startsWith(PLAY + "/") ? url.slice(PLAY.length).split("?")[0] : "";
  if (u.origin !== PLAY || raw !== u.pathname) return false;
  if (dry && /:commit$/.test(raw)) return false;
  return ALLOWED.some(([m, re]) => m === method && re.test(raw));
}
// a production write is one release of one known build, in one of the shapes below. Anything else is refused before it is sent.
const KEEP = ["name", "versionCodes", "releaseNotes", "inAppUpdatePriority"];   // what a release written here may carry, besides its status
const clean = (r, x) => ({ ...Object.fromEntries(KEEP.filter(k => k in r).map(k => [k, r[k]])), ...x });
export function bodyOk(body, want) {
  if (body?.track !== PROD || !Array.isArray(body.releases)) return false;
  const [r] = body.releases;
  if (body.releases.length !== 1 || codes(r).join() !== want.codes.join() || !want.codes.length) return false;
  if (!Object.keys(r).every(k => KEEP.includes(k) || k === "status" || k === "userFraction")) return false;
  if (want.kind === "start") return r.status === "inProgress" && r.userFraction === FRACTION;
  if (want.kind === "halt") return r.status === "halted" && r.userFraction > 0 && r.userFraction < 1;
  if (want.kind === "full" || want.kind === "first") return r.status === "completed" && !("userFraction" in r);
  return false;
}
function prodFail(r) {
  if (r.status === 401 || r.status === 403) {
    const f = playFail(r);
    if (/ה-API של Google Play כבוי/.test(f.why)) return f;
    return Object.assign(new Fail("לחשבון השירות אין הרשאה ל-Production", `Play Console ← Users and permissions ← ship-tail ← App permissions ← לוחית: לסמן "${PERM_PROD}"`, r.status), { access: true });
  }
  return playFail(r);
}
async function play(ctx, method, p, { json, want, cleanup = false, read = false } = {}) {
  const url = PLAY + p;
  if (!allowed(method, url, ctx.dry)) throw new Fail(`refused: ${method} ${p.replace(/edits\/[\w-]+/, "edits/<id>")}`, "", -1);
  if (method === "PUT" && !bodyOk(json, want || {})) throw new Fail(`refused: a production write that is not ${want?.kind || "known"}`, "", -1);
  const r = await call(method, url, { headers: { authorization: "Bearer " + ctx.token, ...(json ? { "content-type": "application/json" } : {}) },
    body: json ? JSON.stringify(json) : undefined, cleanup });
  if (!r.ok) throw Object.assign(read ? playFail(r) : prodFail(r), { raw: String(J(r.text)?.error?.message || "").slice(0, 200) });
  return J(r.text) || {};
}
const EDITS = ctx => `/androidpublisher/v3/applications/${ctx.pkg}/edits`;
const insertEdit = async (ctx, cleanup = false) => (await play(ctx, "POST", EDITS(ctx), { json: {}, cleanup })).id;
const dropEdit = (ctx, id) => play(ctx, "DELETE", `${EDITS(ctx)}/${id}`, { cleanup: true }).catch(() => null);
async function listTracks(ctx, id, cleanup = false) {
  const t = (await play(ctx, "GET", `${EDITS(ctx)}/${id}/tracks`, { cleanup })).tracks;
  if (!Array.isArray(t)) throw new Fail("Google Play החזיר תשובה בלי רשימת מסלולים", "להריץ שוב בעוד כמה דקות");
  return t;
}
const releasesOf = (tracks, name) => tracks.find(t => t.track === name)?.releases || [];
// Play's review state of each release on a track: DRAFT, NOT_SENT_FOR_REVIEW, IN_REVIEW, APPROVED_NOT_PUBLISHED, NOT_APPROVED, PUBLISHED
async function lifecycle(ctx, track) {
  const list = (await play(ctx, "GET", `/androidpublisher/v3/applications/${ctx.pkg}/tracks/${track}/releases`, { read: true })).releases;
  if (!Array.isArray(list)) return [];
  return list.map(x => ({ name: String(x.releaseName || ""), vcs: (x.activeArtifacts || []).map(a => +a.versionCode).filter(Boolean),
    life: String(x.releaseLifecycleState || "").replace("RELEASE_LIFECYCLE_STATE_", "") }));
}
export const lifeOf = (list, r) => (list || []).find(s => s.vcs.includes(top(r)))?.life ?? (list || []).find(s => r?.name && s.name === r.name)?.life ?? "";
const WAITING = { IN_REVIEW: "in review at Google", APPROVED_NOT_PUBLISHED: "approved, waits for Publish in Play Console (managed publishing)",
  NOT_APPROVED: "rejected in Google's review", NOT_SENT_FOR_REVIEW: "not sent for review", DRAFT: "a draft" };

// ---- what to do ----
// promote: the newest completed Alpha release, onto a production track that already has a completed release and no rollout running
// (full: all users at once; an older rollout still running is replaced, and the same build running at a fraction goes to 100%;
// replace: 20% now in place of an older rollout still running)
export function planPromote(tracks, life = {}, want = "", full = false, replace = false) {
  const alpha = releasesOf(tracks, ALPHA).filter(r => r.status === "completed").sort((a, b) => top(b) - top(a))[0];
  const prod = releasesOf(tracks, PROD), live = prod.filter(r => r.status === "completed"), running = prod.find(r => r.status === "inProgress");
  const halted = prod.find(r => r.status === "halted"), base = Math.max(0, ...live.map(top));
  if (!alpha) return { stop: "no-alpha", he: "אין גרסה במסלול Alpha" };
  const vn = vname(alpha);
  // "פרסם" names the version the owner means; a newer build that reached Alpha since is not sent in its place
  if (want && vn !== want) return { stop: "other", vn, he: `הגרסה החדשה ב-Alpha היא ${vn}, לא ${want}` };
  if (lifeOf(life[ALPHA], alpha) === "NOT_APPROVED") return { stop: "rejected", vn, he: `${vn} נדחתה בסקירה של Google ב-Alpha` };
  if (running && top(running) === top(alpha)) return full ? { vn, vc: top(alpha), full: true, completes: true, release: clean(running, { status: "completed" }) }
    : { stop: "running", vn, he: `${vn} כבר בהפצה הדרגתית ב-Production` };
  if (running && !full && !replace) return { stop: "busy", vn, he: `${vname(running)} עדיין בהפצה הדרגתית ב-Production: קודם היא צריכה להגיע ל-100% או להיעצר` };
  if (top(alpha) <= Math.max(base, top(running))) return { stop: "same", vn, he: `${vn} לא חדשה מהגרסה שכבר ב-Production` };
  if (halted && top(halted) >= top(alpha)) return { stop: "paused", vn, he: `ההפצה של ${vname(halted)} עצורה ב-Production, ו-${vn} לא חדשה ממנה` };
  const notes = (alpha.releaseNotes || []).filter(n => n?.language && n?.text);
  if (!notes.length) return { stop: "notes", vn, he: `ל-${vn} ב-Alpha אין הערות שחרור` };
  const release = { name: alpha.name, versionCodes: codes(alpha), status: "completed", releaseNotes: notes };
  if (!live.length && !halted) return { vn, vc: top(alpha), first: true, release };
  if (full) return { vn, vc: top(alpha), full: true, release, replaces: running ? vname(running) : halted ? vname(halted) : "", wasRunning: !!running };
  return { vn, vc: top(alpha), release: { ...release, status: "inProgress", userFraction: FRACTION }, replaces: running ? vname(running) : halted ? vname(halted) : "", wasRunning: !!running };
}
// auto: the release it follows (followed()) and its review state, against what the watch found (state.issues: "<vc>:<issue>" -> first
// found), when the watch first saw the release (state.seen["production:<vc>"], i.e. sent) and when this first saw it published (state.live)
// Review states that need the owner (told once each), and a review that takes longer than SLOW_D days (told once)
const NOTICE = ["NOT_APPROVED", "APPROVED_NOT_PUBLISHED", "NOT_SENT_FOR_REVIEW", "DRAFT"];
export const SLOW_D = 7;
// the staged rollout; else a release to all users not yet seen published here: the newest on the track (nothing newer halted or in draft),
// first seen by the watch in the last KEEP_D days and not by a run that had lost the watch's state (state.reset: everything on Play looks
// new then, also a release published long ago)
export function followed(tracks, state, now) {
  const prod = releasesOf(tracks, PROD), running = prod.find(r => r.status === "inProgress");
  if (running) return running;
  const done = prod.filter(r => r.status === "completed").sort((a, b) => top(b) - top(a))[0];
  if (!done || prod.some(r => top(r) > top(done))) return null;
  const key = `${PROD}:${top(done)}`, seen = state?.seen?.[key];
  return !state?.live?.[key] && seen > (state?.reset ?? -Infinity) && now - seen <= KEEP_D * DAY ? done : null;
}
export function planAuto(tracks, state, now, life) {
  const r = followed(tracks, state, now);
  if (!r) return { act: "idle" };
  const vc = top(r), vn = vname(r), key = `${PROD}:${vc}`, st = lifeOf(life, r), seen = state?.seen?.[key], all = r.status === "completed";
  if (!st) throw new Fail(`Google Play לא החזיר את מצב הסקירה של ${vn} ב-Production`, "לבדוק את הלוג של Release watch");
  const base = { vc, vn, key, fraction: all ? 1 : r.userFraction || 0, all };
  if (st !== "PUBLISHED") {
    const say = NOTICE.includes(st) ? st : st === "IN_REVIEW" && seen && now - seen > SLOW_D * DAY ? "SLOW" : "";
    return { act: "wait", ...base, why: WAITING[st] || st, ...(say && !state?.said?.[`${key}:${say}`] ? { say } : {}) };
  }
  // all users: the first look at it published is told once (state.live), and that is all (no halt, nothing to complete); after a halt here
  // the owner took it to all users in Play Console
  if (all) return { act: "live", ...base, out: now, fresh: true, resumed: !!state?.halted?.[key] };
  // the 48 h start at the first look at it published (again after the owner resumed a halted rollout)
  const halted = state?.halted?.[key], out = state?.live?.[key] ?? now, fresh = !state?.live?.[key];
  Object.assign(base, { out, fresh, resumed: !!halted });
  // an issue halts when the watch found it since it first saw this rollout (one found on Alpha before keeps that earlier time); after a
  // resume, only one found after the halt; never one stamped by a run that had lost the watch's state (state.reset: all looked new then)
  const since = Math.min(seen ?? out, out), reset = state?.reset ?? -Infinity;
  const found = Object.entries(state?.issues || {}).filter(([k, t]) => k.startsWith(vc + ":") && t > reset && (halted ? t > halted : t >= since));
  if (found.length) return { act: "halt", ...base, n: found.length, release: clean(r, { status: "halted", userFraction: r.userFraction }) };
  const end = out + FULL_AFTER_H * HOUR, left = end - now;
  if (left > 0) return { act: fresh ? "live" : "wait", ...base, why: `${Math.ceil(left / HOUR)} h to go at ${Math.round(base.fraction * 100)}%` };
  // 100% only when the watch read Play's crash data past the 48 h (a failed or late watch waits)
  const read = state?.checked?.[vc] ?? 0;
  if (read < end) return { act: "wait", ...base, why: `the crash data was read up to ${read ? new Date(read).toISOString().slice(0, 13) + "h" : "nothing"}, not past ${new Date(end).toISOString().slice(0, 13)}h yet` };
  return { act: "full", ...base, release: clean(r, { status: "completed" }) };
}

// ---- one edit: write, validate, commit, read back ----
async function send(ctx, release, kind) {
  const want = { kind, codes: codes(release) }, id = await insertEdit(ctx);
  let committed = false;
  try {
    await play(ctx, "PUT", `${EDITS(ctx)}/${id}/tracks/${PROD}`, { json: { track: PROD, releases: [release] }, want });
    await play(ctx, "POST", `${EDITS(ctx)}/${id}:validate`);
    try { await play(ctx, "POST", `${EDITS(ctx)}/${id}:commit`); committed = true; }
    catch (e) {   // a commit that got no answer may still have landed
      const l = await landed(ctx, release);
      if (l) committed = true; else if (l === null) throw unsure(); else throw e;
    }
  } finally { if (!committed) await dropEdit(ctx, id); }
  const l = await landed(ctx, release);
  if (l === null) throw unsure();
  if (!l) throw new Fail("Google Play לא מראה את השינוי ב-Production אחרי השליחה", "לבדוק ב-Play Console ← Production");
}
const unsure = () => Object.assign(new Fail("השינוי נשלח ל-Google Play, אבל לא הצלחתי לקרוא בחזרה אם הוא נקלט", "לבדוק ב-Play Console ← Production"), { unsure: true });
async function landed(ctx, release) {
  try {
    const id = await insertEdit(ctx, true);
    try { return releasesOf(await listTracks(ctx, id, true), PROD).some(r => codes(r).join() === codes(release).join() && r.status === release.status); }
    finally { await dropEdit(ctx, id); }
  } catch { return null; }   // unknown, not absent
}
// dry: the release that would be sent is written and validated in an edit that is then deleted, never committed (this checks the
// production permission and Play's own checks of this release; allowed() refuses a commit in dry mode)
async function probe(ctx, release, kind) {
  const id = await insertEdit(ctx);
  try {
    await play(ctx, "PUT", `${EDITS(ctx)}/${id}/tracks/${PROD}`, { json: { track: PROD, releases: [release] }, want: { kind, codes: codes(release) } });
    await play(ctx, "POST", `${EDITS(ctx)}/${id}:validate`);
  } finally { await dropEdit(ctx, id); }
}
async function readTracks(ctx) {
  const id = await insertEdit(ctx);
  try { return await listTracks(ctx, id); } finally { await dropEdit(ctx, id); }
}
async function setup(env) {
  const raw = String(env[SECRET] || "").trim();
  if (!raw) return null;
  const sa = J(raw);
  if (!sa?.client_email || !sa?.private_key) throw new Fail(`הסוד ${SECRET} אינו מפתח JSON של חשבון שירות`, `להדביק בסוד ${SECRET} את כל קובץ ה-JSON של המפתח`);
  return { pkg: env.PLAY_PACKAGE || PKG, dry: env.MODE !== "on", token: await accessToken(sa) };
}
// Play keeps one open edit per app: another workflow's edit (Ship tail, Store listing, the watch's read) deletes ours. Start over, twice.
const editGone = e => /edit has been deleted|edit .{0,20}(expired|not found|does not exist)/i.test(`${e?.why || e?.message || ""} ${e?.raw || ""}`);
async function again(fn) {
  for (let i = 0; ; i++) {
    try { return await fn(); }
    catch (e) {
      if (!editGone(e) || i === 2 || (IO.deadline && IO.deadline - IO.now() < 120000)) throw e;
      IO.out(`another edit replaced ours (${i + 1}): starting over`);
      await IO.sleep(30000 * (i + 1));
    }
  }
}
const fmt = (tracks, life = {}) => tracks.filter(t => t.track === ALPHA || t.track === PROD).map(t => `${t.track}: ${(t.releases || []).map(r => `${r.name || "?"} (${codes(r).join("+")}, ${r.status}` +
  `${r.userFraction ? ` ${Math.round(r.userFraction * 100)}%` : ""}${lifeOf(life[t.track], r) ? `, ${lifeOf(life[t.track], r)}` : ""})`).join(", ") || "-"}`).join("; ");

export async function promote() {
  IO.deadline = IO.now() + BUDGET_MS;
  const R = { cmd: "promote", mode: IO.env.MODE === "on" ? "on" : "dry", code: "", vn: "", vc: 0, why: "", next: "" };
  try {
    const ctx = await setup(IO.env);
    if (!ctx) { note(`${SECRET} is not set: nothing is sent`); return { ...R, code: "nosecret" }; }
    return await again(async () => {
      const tracks = await readTracks(ctx), life = {};
      // the review state only adds a check (a build Google rejected on Alpha is not sent) and the log line; without it the run goes on
      for (const t of [ALPHA, PROD]) try { life[t] = await lifecycle(ctx, t); } catch (e) { note(`the review state of ${t} could not be read: ${String(e?.why || e?.message || e).slice(0, 120)}`); }
      R.tracks = fmt(tracks, life);
      IO.out(`on Play: ${R.tracks}`);
      const flag = k => /^(1|true)$/i.test(String(IO.env[k] || "").trim());
      const P = planPromote(tracks, life, String(IO.env.VERSION || "").trim().replace(/^v/i, ""), flag("FULL"), flag("REPLACE"));
      Object.assign(R, { vn: P.vn || "", vc: P.vc || 0 });
      if (P.stop) { IO.out(`not sent: ${P.stop}`); return { ...R, code: P.stop, why: P.he }; }
      const kind = P.first ? "first" : P.full ? "full" : "start";
      const how = P.first ? "for all users (the first production release)" : P.completes ? "at 100% now (it was running at a fraction)"
        : P.full ? `for all users at once${P.replaces ? `, replacing ${P.replaces}` : ""}` : `at ${FRACTION * 100}%${P.replaces ? `, replacing ${P.replaces}` : ""}`;
      if (ctx.dry) { await probe(ctx, P.release, kind); IO.out(`dry run: would send ${P.vn} (${P.vc}) to ${PROD} ${how}; Play accepted it in an edit that was then deleted`); return { ...R, code: "dry" }; }
      await send(ctx, P.release, kind);
      IO.out(`sent: ${P.vn} (${P.vc}) to ${PROD} ${how}${P.completes ? "" : ", in review"}`);
      return { ...R, code: "sent", replaces: P.replaces, first: !!P.first, full: !!P.full, completes: !!P.completes, wasRunning: !!P.wasRunning };
    });
  } catch (e) { return failed(R, e); }
}
export async function auto() {
  IO.deadline = IO.now() + BUDGET_MS;
  const R = { cmd: "auto", mode: IO.env.MODE === "on" ? "on" : "dry", code: "", vn: "", vc: 0, why: "", next: "" };
  try {
    const ctx = await setup(IO.env);
    if (!ctx) return { ...R, code: "nosecret" };
    return await again(async () => {
      const file = IO.env.STATE || "watch.json", tracks = await readTracks(ctx), state = J(IO.read(file)) || {}, now = IO.now();
      const P = planAuto(tracks, state, now, followed(tracks, state, now) ? await lifecycle(ctx, PROD) : []);
      Object.assign(R, { vn: P.vn || "", vc: P.vc || 0, n: P.n || 0, fraction: P.fraction || 0, resumed: !!P.resumed, all: !!P.all });
      // the watch's watch.json carries this too (live, halted, said); the workflow saves the file after this step
      const save = change => {
        const next = { ...state };
        for (const [part, k, v] of change) { next[part] = { ...(next[part] || {}) }; if (v == null) delete next[part][k]; else next[part][k] = v; }
        for (const part of ["live", "halted", "said"]) for (const k of Object.keys(next[part] || {})) if (IO.now() - next[part][k] > KEEP_D * DAY) delete next[part][k];
        IO.write(file, JSON.stringify(next));
        Object.assign(state, next);
      };
      if (P.act === "idle" || P.act === "wait") {
        IO.out(`production: ${P.act}${P.why ? ` (${P.why})` : ""}`);
        if (!P.say) return { ...R, code: P.act };
        if (ctx.dry) { IO.out(`dry run: would tell ${P.say}`); return { ...R, code: "dry-say" }; }
        // remembered only once the Telegram went out (cli), so an undelivered notice is tried again next run
        return { ...R, code: "stuck", life: P.say, remember: () => { const st = J(IO.read(file)) || {}; IO.write(file, JSON.stringify({ ...st, said: { ...(st.said || {}), [`${P.key}:${P.say}`]: IO.now() } })); } };
      }
      if (ctx.dry) { IO.out(`dry run: would ${{ live: P.all ? "record as published to all users" : "record the start of", halt: "halt", full: "complete" }[P.act]} ${P.vn} (${P.vc})`); return { ...R, code: "dry-" + P.act }; }
      if (P.fresh) save([["live", P.key, P.out]]);
      if (P.act === "live") { IO.out(`published: ${P.vn} (${P.vc}) ${P.all ? "to all users" : `at ${Math.round(P.fraction * 100)}%, ${P.why}`}`); return { ...R, code: "live" }; }
      // after a halt the owner may resume it in Play Console: then the 48 h start again, and only issues found after the halt count (also
      // when Play could not confirm the halt: it may well have landed)
      const halted = () => save([["halted", P.key, IO.now()], ["live", P.key, null]]);
      try { await send(ctx, P.release, P.act); } catch (e) { if (e?.unsure && P.act === "halt") halted(); throw e; }
      if (P.act === "halt") halted();
      IO.out(`${P.act === "halt" ? "halted" : "completed"}: ${P.vn} (${P.vc})`);
      return { ...R, code: P.act === "halt" ? "halted" : "full" };
    });
  } catch (e) { return failed(R, e); }
}
function failed(R, e) {
  const f = e instanceof Fail ? e : new Fail("תקלה בסקריפט: " + String(e?.message || e).slice(0, 120), "לבדוק את הלוג");
  return { ...R, code: "error", why: f.why, next: f.next, status: f.status, access: !!f.access, unsure: !!f.unsure };
}

// ---- the one Telegram ----
// Play's review states in the owner's words (a state not listed shows as it is, folded)
const LIFE_HE = { IN_REVIEW: "בסקירה של גוגל", APPROVED_NOT_PUBLISHED: "אושרה ומחכה ללחיצה על Publish", NOT_APPROVED: "נדחתה בסקירה של גוגל",
  NOT_SENT_FOR_REVIEW: "לא נשלחה לסקירה", DRAFT: "טיוטה", PUBLISHED: "פורסמה" };
export function compose(R, env = {}) {
  const dev = env.PLAY_DEVELOPER_ID, app = env.PLAY_APP_ID, run = env.RUN_URL || "";
  const pc = dev && app ? `https://play.google.com/console/developers/${dev}/app/${app}/tracks/production` : "https://play.google.com/console";
  const v = `לוחית ${escH(R.vn)}`, vc = R.vc || "x", A = (u, t) => `<a href="${escH(u)}">${t}</a>`;
  const tech = [R.vc ? `versionCode ${R.vc}` : ""];
  // kind: today = something for the owner to do, level day, so its family rings by day and in the morning message after a night (a halt too: the
  // rollout is already stopped, and nothing is left to do before the morning); done and info are quiet, and alert.mjs where() says when they
  // are told: at once (approved and out, or why a "פרסם" was not sent) or in the morning message (sent, at 100%, Google is only slow)
  const out = (key, link, kind, title, text, what = "") => ({ key, link, kind, level: kind === "info" || key.startsWith("prod:sent:") ? "summary" : "day", today: kind === "today" ? "loud" : "silent",
    // a notice of finished work (sent, approved, at 100%) is told once, quietly, and recorded closed (weekly noise review 8.11.2026)
    ...(kind === "done" ? { outcome: "self" } : {}),
    text: msg({ kind, area: "app", title, text, what, raw: tech.filter(Boolean).join(" · ") }) });
  const watch = `אם תופיע קריסה חדשה שלא הייתה בגרסאות הקודמות, ההפצה תיעצר לבד. אם לא, היא תגיע ל-100% כ-${FULL_AFTER_H} שעות אחרי שהמעקב יראה אותה.`;
  const noHalt = "בהפצה לכולם אין עצירה אוטומטית: אם תופיע קריסה חדשה, תגיע הודעה מהמעקב, והתיקון הוא גרסה חדשה.";
  if (R.code === "sent" && R.first) return out(`prod:sent:${vc}`, pc, "done", `${v} נשלחה ל-Production לכל המשתמשים`,
    `זו ההפצה הראשונה, ו-Google לא מאפשרת בה הפצה הדרגתית. היא תתחיל אחרי אישור Google (בהפצה ראשונה זה יכול לקחת כמה ימים). מהגרסה הבאה, "פרסם" מתחיל ב-${FRACTION * 100}%.`, `לחכות לאישור. ${A(pc, "Play Console")}`);
  if (R.code === "sent" && R.completes) return out(`prod:full:${vc}`, pc, "done", `${v} הועברה ל-100% מהמשתמשים ב-Production`, `לפי הבקשה, בלי לחכות ${FULL_AFTER_H} שעות.`);
  if (R.code === "sent" && R.full) return out(`prod:sent:${vc}`, pc, "done", `${v} נשלחה ל-Production לכל המשתמשים בבת אחת, לפי הבקשה` +
    `${R.replaces ? `, במקום ${escH(R.replaces)}${R.wasRunning ? " שהייתה בהפצה הדרגתית" : " שההפצה שלה עצורה"}` : ""}`,
    `היא תתחיל אחרי אישור Google. ${noHalt}`);
  if (R.code === "sent") return out(`prod:sent:${vc}`, pc, "done", `${v} נשלחה ל-Production בהפצה הדרגתית ל-${FRACTION * 100}% מהמשתמשים`,
    `היא תתחיל אחרי אישור Google.${R.replaces ? R.wasRunning ? ` היא מחליפה את ${escH(R.replaces)}, שהייתה בהפצה הדרגתית: מי שכבר קיבל אותה נשאר איתה עד שהחדשה תגיע אליו.`
      : ` היא מחליפה את ${escH(R.replaces)}, שההפצה שלה עצורה.` : ""} ${watch}`);
  const pct = `${Math.round((R.fraction || FRACTION) * 100)}%`;
  if (R.code === "live" && R.all) return out(`prod:live:${vc}`, pc, "done", R.resumed ? `ההפצה של ${v} ב-Production חודשה, והיא עלתה לכל המשתמשים`
    : `Google אישרה את ${v}, והיא עלתה לכל המשתמשים ב-Production`, noHalt);
  if (R.code === "live" && R.resumed) return out(`prod:live:${vc}`, pc, "done", `ההפצה של ${v} ב-Production חודשה (${pct} מהמשתמשים)`,
    `אם לא תופיע קריסה חדשה מאז העצירה, היא תגיע ל-100% לבד בעוד ${FULL_AFTER_H} שעות.`);
  if (R.code === "live") return out(`prod:live:${vc}`, pc, "done", `Google אישרה את ${v}, והיא עלתה ל-${pct} מהמשתמשים ב-Production`,
    `אם לא תופיע קריסה חדשה, היא תגיע ל-100% לבד בעוד ${FULL_AFTER_H} שעות.`);
  if (R.code === "stuck") {
    const po = dev && app ? `https://play.google.com/console/developers/${dev}/app/${app}/publishing` : "https://play.google.com/console", P = A(po, "Play Console");
    const key = `prod:wait:${vc}:${tag(R.life)}`;
    const t = {
      NOT_APPROVED: ["today", `Google דחתה את ${v} ל-Production`, "הגרסה לא מגיעה למשתמשים. הסיבה במייל מ-Google וב-Play Console ← Policy status.", `לכתוב בשרשור "מוצר ושחרורים". אחרי התיקון: "שחרר" לגרסה חדשה, ואז "פרסם". ${P}`],
      APPROVED_NOT_PUBLISHED: ["today", `Google אישרה את ${v} ל-Production, והיא מחכה ללחיצה`, "Managed publishing מופעל, ולכן הגרסה לא יוצאת עד שמפרסמים אותה ידנית.", `Play Console ← Publishing overview ← Publish. ${P}`],
      NOT_SENT_FOR_REVIEW: ["today", `${v} ב-Production לא נשלחה לסקירה של Google`, "בלי הסקירה הגרסה לא מגיעה למשתמשים.", `Play Console ← Publishing overview ← Send changes for review. ${P}`],
      DRAFT: ["today", `${v} ב-Production נשמרה כטיוטה`, "היא לא נשלחה לסקירה, ולכן לא מגיעה למשתמשים.", `Play Console ← Publishing overview. ${P}`],
      SLOW: ["info", `${v} בסקירה של Google ל-Production כבר יותר מ-${SLOW_D} ימים`, "זה קורה לפעמים, והגרסה הקודמת ממשיכה לעבוד.", ""],
    }[R.life];
    if (t) return out(key, po, t[0], t[1], t[2], t[3]);
    tech.push(`state ${R.life}`);
    return out(key, po, "info", `${v} ב-Production: ${escH(LIFE_HE[R.life] || "מצב לא מוכר")}`, `השרשור "מוצר ושחרורים" בודק את זה ב-${P}.`);
  }
  if (R.code === "full") return out(`prod:full:${vc}`, pc, "done", `${v} הגיעה ל-100% מהמשתמשים ב-Production`, `${FULL_AFTER_H} שעות בלי קריסה חדשה.`);
  if (R.code === "halted") return out(`prod:halt:${vc}`, pc, "today", `עצרתי את ההפצה של ${v} ב-Production (${Math.round((R.fraction || 0) * 100)}% מהמשתמשים)`,
    `${R.n === 1 ? "קריסה חדשה אחת" : `${R.n} קריסות חדשות`} שלא היו בגרסאות הקודמות (הפרטים בהודעה מהמעקב). מי שכבר עדכן נשאר עם ${escH(R.vn)}, וכל השאר נשארים עם הגרסה הקודמת.`,
    `לכתוב בשרשור "מוצר ושחרורים": מתקנים ומשחררים גרסה חדשה. אם זו לא בעיה אמיתית: Play Console ← Production ← Resume rollout. ${A(pc, "Play Console")}`);
  if (R.code === "error") {
    const w = whyHe(R.why); if (w.raw) tech.push(w.raw);
    return out(`prod:fail:${R.access ? "access" : R.cmd}`, run, "today", `${R.cmd === "promote" ? "הפרסום ל-Production" : "הבדיקה של ההפצה ב-Production"} נכשל${R.cmd === "promote" ? "" : "ה"}`,
      `${w.he}.${R.unsure ? " ייתכן שהשינוי כן נקלט." : " שום דבר ב-Production לא השתנה."}`, `${R.next ? escH(R.next) + "." : 'לכתוב בשרשור "מוצר ושחרורים".'}${run ? ` ${A(run, "הלוג")}` : ""}`);
  }
  // promote stood down (same, busy, running, paused, notes, rejected, other, no-alpha): the owner asked, so the owner hears why, at once and
  // quietly; whoever started the run for the owner (the product thread) reads the same and goes on from there
  { const w = whyHe(R.why); if (w.raw) tech.push(w.raw);
    return out(`prod:stop:${tag(R.code + R.vn)}`, run, "info", "לא נשלח ל-Production", `${w.he}. השרשור "מוצר ושחרורים" ממשיך מכאן.${run ? ` ${A(run, "הלוג")}` : ""}`); }
}
async function telegram(text) {
  const r = await call("POST", `https://api.telegram.org/bot${IO.env.TELEGRAM_BOT_TOKEN}/sendMessage`, { headers: { "content-type": "application/json" },
    body: JSON.stringify({ chat_id: IO.env.TELEGRAM_CHAT_ID, text, parse_mode: "HTML", disable_web_page_preview: true }), timeout: 20000, once: true });
  IO.out(`telegram ${r.status || "no answer"}`);
  return r.ok;
}
// who hears: promote on, always (it is the owner's own request); auto, only when the rollout went live, halted, completed, needs the owner
// (stuck) or failed; dry runs only print
export async function tell(R) {
  const quiet = R.mode !== "on" || ["nosecret", "idle", "wait"].includes(R.code) || R.code.startsWith("dry");   // "stuck" is told
  if (quiet) return true;
  const m = compose(R, IO.env);
  IO.summary(`### Production: message\n\n${m.text.replace(/https:\/\/play\.google\.com\/console\S*/g, "Play Console").replace(/\n/g, "  \n")}`);
  if (!IO.env.TELEGRAM_BOT_TOKEN || !IO.env.TELEGRAM_CHAT_ID) { note("TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID are not set: the message is only in the job summary"); return true; }
  let router = IO.router;
  if (!router) try { router = await import("./alert.mjs"); } catch { /* legacy below */ }
  const r = router ? await router.alert(m.level, m.key, m.text, m.link, { today: m.today, fresh: R.cmd === "promote", ...(m.outcome ? { outcome: m.outcome } : {}), legacy: () => telegram(m.text) })
    : { delivered: await telegram(m.text) };
  // a build on its way to Production settles every notice before it: an Alpha upload, a wait for Google or for a press, a halted rollout (it is
  // resumed, or replaced). This message says it, so the router does not tell their end again
  if (router?.resolve && ["sent", "live", "full"].includes(R.code)) try { await router.resolve(["ship:done:", "prod:wait:", "prod:halt:"], { tell: false }); } catch { /* they stay open until the next step */ }
  return !!r.delivered;
}
// a run that worked ends the failures it proves over (the router tells each announced one "חזר לתקין"): a send to Production its own
// and the access one; a rollout check its own, and the access one only when it wrote to Play (completed or halted)
function settles(R) {
  if (R.mode !== "on") return [];
  if (R.cmd === "promote") return R.code === "sent" ? ["prod:fail:promote", "prod:fail:access"] : [];
  if (["error", "nosecret"].includes(R.code) || R.code.startsWith("dry")) return [];
  return ["prod:fail:auto", ...(["full", "halted"].includes(R.code) ? ["prod:fail:access"] : [])];
}
async function settle(R) {
  const pre = settles(R);
  if (!pre.length) return;
  let router = IO.router;
  if (!router) try { router = await import("./alert.mjs"); } catch { return; }
  if (router?.resolve) try { await router.resolve(pre); } catch { /* the morning ledger still shows them */ }
}

// ---- CLI ----
export async function cli(argv) {
  const cmd = argv[0] || "";
  if (cmd === "gate") {
    const g = prodGate(IO.env);
    for (const n of g.notes) note(n);
    IO.output("mode", g.mode);
    IO.out(`gate: mode=${g.mode}`);
    return 0;
  }
  if (cmd === "selftest") return selftest();
  if (cmd !== "promote" && cmd !== "auto") { IO.out("usage: play-production.mjs promote|auto|gate|selftest"); return 2; }
  const R = cmd === "promote" ? await promote() : await auto();
  IO.output("code", R.code);
  IO.summary([`### Production ${R.cmd} (${R.mode})`, "", `- result: **${R.code}**${R.why ? `: ${R.why}` : ""}`, R.tracks ? `- on Play: ${R.tracks}` : ""].filter(Boolean).join("\n"));
  if (R.code === "error") IO.out(`::${cmd === "promote" ? "error" : "warning"}::Production ${cmd} failed${R.status > 0 ? ` (${R.status})` : ""}: ${R.why}`);
  const told = await tell(R);
  await settle(R);
  if (told && R.remember && R.mode === "on") R.remember();
  // a manual promote that failed is red for its caller; auto reports through the Telegram and stays green unless that was not delivered
  return (R.code === "error" && cmd === "promote") || !told ? 1 : 0;
}

// ---- selftest (offline) ----
async function selftest() {
  const fails = [], ok = (c, m) => { if (!c) fails.push(m); };
  const group = async (name, fn) => { try { await fn(); } catch (e) { fails.push(`${name} crashed: ${String(e?.stack || e).split("\n").slice(0, 3).join(" | ")}`); } };
  const saved = { ...IO }, realFetch = globalThis.fetch;
  const { privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const SA = { type: "service_account", client_email: "ship@luchit-test.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) };
  const TOKEN = "ya29.SECRET-ACCESS-TOKEN-p1", TG = "777:SECRET-BOT-TOKEN-p2", T0 = Date.UTC(2026, 9, 25, 9), PKGP = `/androidpublisher/v3/applications/${PKG}/edits`;
  const NOTES = [{ language: "iw-IL", text: "• תיקון נתוני גרירה" }];
  const A = (vn, vc, status = "completed", x = {}) => ({ name: vn, versionCodes: [String(vc)], status, ...(status === "completed" ? { releaseNotes: NOTES } : {}), ...x });
  const T = (alpha, prod) => [{ track: "alpha", releases: alpha }, ...(prod ? [{ track: "production", releases: prod }] : []), { track: "internal", releases: [] }];
  const NORMAL = T([A("1.34", 115)], [A("1.33", 110)]);
  function world(o = {}) {
    const W = { calls: [], printed: [], outputs: {}, sums: [], tg: [], seq: 0, clock: o.now ?? T0, fail: structuredClone(o.fail || {}), edits: new Map(), tracks: structuredClone(o.tracks ?? NORMAL),
      files: { "watch.json": o.state ? JSON.stringify(o.state) : null } };
    const res = (s, b) => new Response(s === 204 ? null : JSON.stringify(b ?? {}), { status: s });
    const take = op => { const q = W.fail[op]; if (q && q.length) { const s = q.shift(); return typeof s === "object" ? res(s.status, { error: { message: s.msg } }) : s === 0 ? "drop" : res(s, { error: { message: "scripted " + s } }); } return null; };
    W.fetch = async (url, opt = {}) => {
      const method = opt.method || "GET", u = new URL(url), p = u.pathname;
      W.calls.push({ method, url, body: opt.body });
      if (url === TOKEN_URL) return res(200, { access_token: TOKEN });
      if (u.host === "api.telegram.org") { if (o.tgDown) return res(502, {}); W.tg.push(J(opt.body)); return res(200, { ok: true }); }
      if (u.origin !== PLAY || opt.headers?.authorization !== "Bearer " + TOKEN) return res(401, {});
      // review state: every release on the track is published unless o.life says otherwise ({ versionCode: state }); o.life.none lists nothing
      const rl = p.match(/\/tracks\/(\w+)\/releases$/);
      if (method === "GET" && rl) {
        const e = take("life"); if (e) return e;
        if (o.life?.none) return res(200, {});
        return res(200, { releases: (W.tracks.find(t => t.track === rl[1])?.releases || []).map(r => ({ track: rl[1], releaseName: r.name, activeArtifacts: r.versionCodes.map(v => ({ versionCode: +v })),
          releaseLifecycleState: "RELEASE_LIFECYCLE_STATE_" + (o.life?.[r.versionCodes[0]] || "PUBLISHED") })) });
      }
      const id = p.match(/edits\/([\w-]+)/)?.[1];
      if (method === "POST" && p === PKGP && W.fail.readback && W.calls.some(c => c.url.endsWith(":commit"))) return res(503, { error: { message: "unavailable" } });
      if (method === "POST" && p === PKGP) { const nid = "e" + ++W.seq; W.edits.set(nid, { tracks: structuredClone(W.tracks) }); return res(200, { id: nid }); }
      const ed = W.edits.get(id);
      if (!ed) return res(404, { error: { message: "edit not found" } });
      if (method === "GET" && p.endsWith("/tracks")) return res(200, { tracks: ed.tracks });
      if (method === "PUT" && p.endsWith("/tracks/production")) {
        const e = take("put"); if (e) return e;
        const b = J(opt.body), keep = (ed.tracks.find(t => t.track === "production")?.releases || []).filter(r => r.status === "completed" && b.releases[0].status !== "completed");
        // Play keeps the completed release under a staged rollout; a completed rollout replaces it
        ed.tracks = ed.tracks.filter(t => t.track !== "production").concat([{ track: "production", releases: b.releases.some(r => r.status === "completed" || JSON.stringify(b.releases) === JSON.stringify(keep)) ? b.releases : [...b.releases, ...keep.filter(k => !b.releases.some(r => r.versionCodes.join() === k.versionCodes.join()))] }]);
        return res(200, b);
      }
      if (method === "DELETE") { W.edits.delete(id); return res(204); }
      if (p.endsWith(":validate")) return take("validate") || res(200, {});
      if (p.endsWith(":commit")) {
        const e = take("commit"); if (e && e !== "drop") return e;
        if (!o.ghost) W.tracks = ed.tracks;   // ghost: Play answers 200 and keeps the old track
        W.edits.delete(id);
        if (e === "drop") throw Object.assign(new Error("aborted"), { name: "AbortError" });
        return res(200, { id });
      }
      return res(400, { error: { message: "unexpected" } });
    };
    return W;
  }
  const ENV = { [SECRET]: JSON.stringify(SA), MODE: "on", EVENT: "workflow_dispatch", TELEGRAM_BOT_TOKEN: TG, TELEGRAM_CHAT_ID: "42", RUN_URL: "https://github.com/ddsabag/vehicle-app/actions/runs/7" };
  const run = async (o = {}, env = {}, argv = ["promote"]) => {
    const W = world(o);
    globalThis.fetch = W.fetch;
    Object.assign(IO, { env: { ...ENV, ...env }, fetch: W.fetch, now: () => W.clock, sleep: async ms => { W.clock += ms; }, deadline: 0, router: o.router || null,
      out: s => W.printed.push(s), output: (k, v) => { W.outputs[k] = v; }, summary: s => W.sums.push(s), read: p => W.files[p] ?? null, write: (p, s) => { W.files[p] = s; } });
    W.code = await cli(argv);
    W.state = J(W.files["watch.json"] || "null");
    W.puts = W.calls.filter(c => c.method === "PUT").map(c => J(c.body));
    W.prod = W.tracks.find(t => t.track === "production")?.releases || [];
    return W;
  };
  const committed = W => W.calls.some(c => c.url.endsWith(":commit"));
  let W;

  await group("allowed and bodies", async () => {
    const E = `${PLAY}${PKGP}/e1`;
    ok(allowed("PUT", `${E}/tracks/production`, false) && allowed("PUT", `${E}/tracks/production`, true) && allowed("GET", `${E}/tracks`, true), "allowed: production write, reads");
    ok(allowed("POST", `${E}:commit`, false) && !allowed("POST", `${E}:commit`, true), "allowed: commit on only");
    for (const [m, u] of [["PUT", `${E}/tracks/alpha`], ["PUT", `${E}/tracks/beta`], ["PUT", `${E}/tracks/internal`], ["PATCH", `${E}/tracks/production`], ["PUT", `${E}/tracks/production/../alpha`],
      ["PUT", `${E}/tracks/production%2F..%2Falpha`], ["POST", `${PLAY}/upload${PKGP}/e1/bundles`], ["PATCH", `${E}/listings/iw-IL`], ["PUT", `https://evil.example${PKGP}/e1/tracks/production`]])
      ok(!allowed(m, u, false), `allowed: refuses ${m} ${u.replace(PLAY, "")}`);
    const S = r => ({ track: "production", releases: [r] }), C = ["115"];
    ok(bodyOk(S({ versionCodes: C, status: "inProgress", userFraction: 0.2 }), { kind: "start", codes: C }), "body: start at 20%");
    for (const [b, w, m] of [[S({ versionCodes: C, status: "inProgress", userFraction: 1 }), "start", "100% start"], [S({ versionCodes: C, status: "completed" }), "start", "completed start"],
      [S({ versionCodes: ["116"], status: "inProgress", userFraction: 0.2 }), "start", "another build"], [{ track: "alpha", releases: [{ versionCodes: C, status: "inProgress", userFraction: 0.2 }] }, "start", "alpha"],
      [{ track: "production", releases: [{ versionCodes: C, status: "inProgress", userFraction: 0.2 }, { versionCodes: ["110"], status: "completed" }] }, "start", "two releases"],
      [S({ versionCodes: C, status: "completed", userFraction: 0.2 }), "full", "full with fraction"], [S({ versionCodes: C, status: "halted" }), "halt", "halt without fraction"], [S({ versionCodes: C, status: "draft" }), "full", "draft"]])
      ok(!bodyOk(b, { kind: w, codes: C }), "body: refuses " + m);
    ok(bodyOk(S({ versionCodes: C, status: "completed" }), { kind: "full", codes: C }) && bodyOk(S({ versionCodes: C, status: "halted", userFraction: 0.2 }), { kind: "halt", codes: C }), "body: full and halt");
  });

  await group("gate", async () => {
    const g = (v, e) => prodGate({ SHIP_TAIL: v, REF: "refs/heads/main", ...e }).mode;
    ok(g("", { EVENT: "workflow_dispatch" }) === "dry" && g("", { EVENT: "workflow_dispatch", INPUT_MODE: "on" }) === "on" && g("dry", { EVENT: "workflow_dispatch", INPUT_MODE: "on" }) === "dry", "gate: manual, default dry, never above the switch");
    ok(g("", { EVENT: "push" }) === "off" && g("", { EVENT: "schedule" }) === "off" && g("", { EVENT: "workflow_run" }) === "off", "gate: never without a manual run");
    ok(g("", { EVENT: "workflow_dispatch", INPUT_MODE: "on", REF: "refs/heads/x" }) === "dry" && g("off", { EVENT: "workflow_dispatch", INPUT_MODE: "on" }) === "off", "gate: branch dry, off off");
  });

  await group("promote", async () => {
    W = await run();
    ok(W.outputs.code === "sent" && W.code === 0 && committed(W), "promote: sent " + W.printed.join(" | "));
    ok(W.puts.length === 1 && W.puts[0].releases.length === 1 && W.puts[0].releases[0].status === "inProgress" && W.puts[0].releases[0].userFraction === 0.2 && W.puts[0].releases[0].versionCodes.join() === "115"
      && W.puts[0].releases[0].name === "1.34" && W.puts[0].releases[0].releaseNotes[0].text === NOTES[0].text, "promote: the alpha build at 20% with its notes " + JSON.stringify(W.puts));
    ok(W.tracks.find(t => t.track === "alpha").releases[0].versionCodes.join() === "115" && W.prod.some(r => r.status === "completed" && r.versionCodes.join() === "110"), "promote: alpha untouched, 1.33 still serves the rest");
    ok(W.tg.length === 1 && W.tg[0].text.includes("1.34") && W.tg[0].text.includes("20%") && W.edits.size === 0, "promote: one Telegram, no edit left " + W.tg.map(x => x.text));
    // stand-downs: each one sends nothing to Play, tells why
    // the first production release: all users, completed, its own message
    for (const tracks of [T([A("1.33", 110)]), T([A("1.33", 110)], [])]) {
      W = await run({ tracks });
      ok(W.outputs.code === "sent" && W.puts.length === 1 && W.puts[0].releases.length === 1 && W.puts[0].releases[0].status === "completed" && !("userFraction" in W.puts[0].releases[0])
        && W.puts[0].releases[0].versionCodes.join() === "110" && W.prod.some(r => r.status === "completed" && r.versionCodes.join() === "110") && W.tg[0]?.text.includes("ההפצה הראשונה"), "promote: first release to all users " + JSON.stringify(W.puts) + W.tg.map(x => x.text));
    }
    W = await run({ tracks: T([A("1.33", 110)], []) }, { MODE: "dry" });
    ok(W.outputs.code === "dry" && !committed(W) && W.puts.length === 1 && W.puts[0].releases[0].status === "completed" && W.printed.some(l => l.includes("first production release")), "dry first: the first release tried " + W.printed.join(" | "));
    W = await run({ tracks: T([A("1.33", 110)], []), fail: { validate: [{ status: 400, msg: "Countries not set" }] } }, { MODE: "dry" });
    ok(W.outputs.code === "error" && W.printed.some(l => l.startsWith("::error::") && l.includes("Countries not set")) && W.edits.size === 0 && W.code === 1, "dry first: Play's own refusal shows, edit dropped");
    W = await run({ tracks: T([A("1.33", 110)], []), fail: { put: [403] } }, { MODE: "dry" });
    ok(W.outputs.code === "error" && W.tg.length === 0 && W.edits.size === 0, "dry first: 403 = the permission is missing");
    for (const [name, tracks, code] of [["same", T([A("1.33", 110)], [A("1.33", 110)]), "same"],
      ["older", T([A("1.33", 110)], [A("1.34", 115)]), "same"], ["running", T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), "running"],
      ["busy", T([A("1.35", 120)], [A("1.34", 115, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), "busy"], ["no alpha", T([A("1.34", 115, "draft")], [A("1.33", 110)]), "no-alpha"],
      ["halted newer", T([A("1.34", 115)], [A("1.34", 115, "halted", { userFraction: 0.2 }), A("1.33", 110)]), "paused"], ["no notes", T([{ name: "1.34", versionCodes: ["115"], status: "completed" }], [A("1.33", 110)]), "notes"]]) {
      W = await run({ tracks });
      ok(W.outputs.code === code && !W.puts.length && !committed(W) && W.tg.length === 1 && W.tg[0].text.includes("<b>לא נשלח ל-Production</b>") && W.code === 0, `promote ${name}: ${W.outputs.code} ${W.tg.map(x => x.text)}`);
    }
    W = await run({ life: { 115: "NOT_APPROVED" } });
    ok(W.outputs.code === "rejected" && !W.puts.length && W.tg[0]?.text.includes("נדחתה"), "promote: a build Google rejected on Alpha is not sent");
    W = await run({ fail: { life: [403, 403] } });
    ok(W.outputs.code === "sent" && W.printed.some(l => l.includes("review state of alpha could not be read")), "promote: no review state = goes on " + W.printed.join(" | "));
    W = await run({ life: { 115: "IN_REVIEW" } });
    ok(W.outputs.code === "sent" && W.printed.some(l => l.includes("IN_REVIEW")), "promote: an Alpha build still in review is sent (both reviews run together)");
    // a halted older rollout is replaced by the new build
    W = await run({ tracks: T([{ ...A("1.35", 120), name: "120 (1.35)" }], [{ ...A("1.34", 115, "halted", { userFraction: 0.2 }), name: "115 (1.34)" }, A("1.33", 110)]) });
    ok(W.outputs.code === "sent" && W.puts[0].releases[0].versionCodes.join() === "120" && W.puts[0].releases[0].name === "120 (1.35)" && W.tg[0].text.includes("לוחית 1.35 נשלחה") && W.tg[0].text.includes("מחליפה את 1.34"), "promote over a halted older rollout, versions by name " + W.tg.map(x => x.text));
    // replace (the owner asked not to wait for 100%): the newer build at 20% in place of the rollout still running; 1.33 still serves the rest
    const BUSY = T([{ ...A("1.35", 120), name: "120 (1.35)" }], [{ ...A("1.34", 115, "inProgress", { userFraction: 0.2 }), name: "115 (1.34)" }, A("1.33", 110)]), REPL = { REPLACE: "1" };
    W = await run({ tracks: BUSY }, REPL);
    ok(W.outputs.code === "sent" && W.code === 0 && committed(W) && W.puts.length === 1 && W.puts[0].releases.length === 1 && W.puts[0].releases[0].status === "inProgress" && W.puts[0].releases[0].userFraction === 0.2
      && W.puts[0].releases[0].versionCodes.join() === "120" && W.puts[0].releases[0].releaseNotes[0].text === NOTES[0].text && W.prod.length === 2
      && W.prod.some(r => r.status === "inProgress" && r.versionCodes.join() === "120") && W.prod.some(r => r.status === "completed" && r.versionCodes.join() === "110"), "replace: 20% in place of the running rollout " + JSON.stringify(W.prod));
    ok(W.tg.length === 1 && W.tg[0].text.includes("בהפצה הדרגתית ל-20%") && W.tg[0].text.includes("מחליפה את 1.34, שהייתה בהפצה הדרגתית") && W.printed.some(l => l.includes("at 20%, replacing 1.34, in review")), "replace: told " + W.tg.map(x => x.text) + W.printed.join(" | "));
    for (const [name, tracks, code] of [["same build running", T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), "running"],
      ["not newer", T([A("1.34", 115)], [A("1.35", 120, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), "same"]]) {
      W = await run({ tracks }, REPL);
      ok(W.outputs.code === code && !W.puts.length && !committed(W), `replace ${name}: ${W.outputs.code}`);
    }
    W = await run({ tracks: BUSY }, { ...REPL, MODE: "dry" });
    ok(W.outputs.code === "dry" && !committed(W) && W.puts.length === 1 && W.puts[0].releases[0].status === "inProgress" && W.prod.some(r => r.versionCodes.join() === "115" && r.status === "inProgress")
      && W.printed.some(l => l.includes("would send 1.35 (120) to production at 20%, replacing 1.34")), "replace dry: tried, nothing sent " + W.printed.join(" | "));
  });

  await group("promote full", async () => {
    const FULL = { FULL: "1" }, only = (W, vc) => W.prod.length === 1 && W.prod[0].versionCodes.join() === vc && W.prod[0].status === "completed";
    // an older rollout still running is replaced: the Alpha build to all users at once, with its notes
    const BUSY = T([{ ...A("1.35", 120), name: "120 (1.35)" }], [{ ...A("1.34", 115, "inProgress", { userFraction: 0.2 }), name: "115 (1.34)" }, A("1.33", 110)]);
    W = await run({ tracks: BUSY }, FULL);
    ok(W.outputs.code === "sent" && W.code === 0 && committed(W) && W.puts.length === 1 && W.puts[0].releases.length === 1 && W.puts[0].releases[0].status === "completed" && !("userFraction" in W.puts[0].releases[0])
      && W.puts[0].releases[0].versionCodes.join() === "120" && W.puts[0].releases[0].name === "120 (1.35)" && W.puts[0].releases[0].releaseNotes[0].text === NOTES[0].text && only(W, "120"),
    "full: replaces the running rollout, all users " + JSON.stringify(W.puts) + JSON.stringify(W.prod));
    ok(W.tg.length === 1 && W.tg[0].text.includes("לוחית 1.35 נשלחה ל-Production לכל המשתמשים בבת אחת") && W.tg[0].text.includes("במקום 1.34 שהייתה בהפצה הדרגתית") && !W.tg[0].text.includes("20%")
      && W.printed.some(l => l.includes("for all users at once, replacing 1.34, in review")), "full: told " + W.tg.map(x => x.text) + W.printed.join(" | "));
    W = await run({ tracks: BUSY });
    ok(W.outputs.code === "busy" && !W.puts.length, "not full: the same picture stands down as before");
    // nothing running: all users at once
    W = await run({}, FULL);
    ok(W.outputs.code === "sent" && W.puts[0].releases[0].status === "completed" && !("userFraction" in W.puts[0].releases[0]) && only(W, "115") && !W.tg[0].text.includes("במקום"), "full: nothing running " + JSON.stringify(W.prod) + W.tg.map(x => x.text));
    // the same build running at a fraction goes to 100% now, with only the fields a release written here may carry
    W = await run({ tracks: T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2, releaseNotes: NOTES, countryTargeting: { countries: ["IL"], includeRestOfWorld: false } }), A("1.33", 110)]) }, FULL);
    ok(W.outputs.code === "sent" && W.puts[0].releases[0].status === "completed" && !("userFraction" in W.puts[0].releases[0]) && !("countryTargeting" in W.puts[0].releases[0]) && W.puts[0].releases[0].releaseNotes
      && only(W, "115") && W.tg[0]?.text.includes("הועברה ל-100%") && !W.printed.some(l => l.includes("in review")), "full: the same build running goes to 100% " + JSON.stringify(W.puts) + W.tg.map(x => x.text));
    W = await run({ tracks: T([A("1.35", 120)], [A("1.34", 115, "halted", { userFraction: 0.2 }), A("1.33", 110)]) }, FULL);
    ok(W.outputs.code === "sent" && W.puts[0].releases[0].status === "completed" && W.puts[0].releases[0].versionCodes.join() === "120" && W.tg[0]?.text.includes("במקום 1.34 שההפצה שלה עצורה"), "full: over a halted older rollout " + W.tg.map(x => x.text));
    // the rules that still hold
    for (const [name, tracks, env, code] of [["same", T([A("1.33", 110)], [A("1.33", 110)]), {}, "same"],
      ["older than the running one", T([A("1.34", 115)], [A("1.35", 120, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), {}, "same"],
      ["halted newer", T([A("1.34", 115)], [A("1.34", 115, "halted", { userFraction: 0.2 }), A("1.33", 110)]), {}, "paused"],
      ["no notes", T([{ name: "1.35", versionCodes: ["120"], status: "completed" }], [A("1.34", 115, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), {}, "notes"],
      ["another version", BUSY, { VERSION: "1.36" }, "other"], ["no alpha", T([A("1.35", 120, "draft")], [A("1.33", 110)]), {}, "no-alpha"]]) {
      W = await run({ tracks }, { ...FULL, ...env });
      ok(W.outputs.code === code && !W.puts.length && !committed(W) && W.tg[0]?.text.includes("<b>לא נשלח ל-Production</b>"), `full ${name}: ${W.outputs.code}`);
    }
    W = await run({ tracks: BUSY, life: { 120: "NOT_APPROVED" } }, FULL);
    ok(W.outputs.code === "rejected" && !W.puts.length, "full: a build Google rejected on Alpha is not sent");
    // dry: tried in an edit that is deleted, the running rollout untouched
    W = await run({ tracks: BUSY }, { ...FULL, MODE: "dry" });
    ok(W.outputs.code === "dry" && !committed(W) && W.puts.length === 1 && W.puts[0].releases[0].status === "completed" && W.tg.length === 0 && W.edits.size === 0
      && W.printed.some(l => l.includes("would send 1.35 (120) to production for all users at once, replacing 1.34")) && W.prod.some(r => r.status === "inProgress"), "full dry: tried, nothing sent " + W.printed.join(" | "));
    W = await run({ tracks: BUSY }, { FULL: "true" });
    ok(W.outputs.code === "sent" && W.puts[0].releases[0].status === "completed", "full: FULL=true");
    for (const f of ["0", "false", ""]) { W = await run({ tracks: BUSY }, { FULL: f }); ok(W.outputs.code === "busy", `full: FULL=${f || "(empty)"} is not full`); }
  });

  await group("promote dry and errors", async () => {
    W = await run({}, { MODE: "dry" });
    ok(W.outputs.code === "dry" && !committed(W) && W.puts.length === 1 && W.puts[0].releases[0].userFraction === 0.2 && W.puts[0].releases[0].versionCodes.join() === "115" && W.tg.length === 0 && W.edits.size === 0
      && W.prod.every(r => r.versionCodes.join() !== "115"), "dry: the release tried in an edit that is deleted, nothing sent " + JSON.stringify(W.puts));
    W = await run({ fail: { put: [403] } });
    ok(W.outputs.code === "error" && W.code === 1 && !committed(W) && W.edits.size === 0 && W.tg[0]?.text.includes(PERM_PROD), "403: the permission to add " + W.tg.map(x => x.text));
    W = await run({ fail: { commit: [0] } });
    ok(W.outputs.code === "sent", "commit without an answer that landed = sent");
    W = await run({ fail: { commit: [500, 500, 500, 500] } });
    ok(W.outputs.code === "error" && W.prod.every(r => r.versionCodes.join() !== "115"), "commit 5xx: error, production unchanged");
    const GONE = { status: 400, msg: "This Edit has been deleted." };
    W = await run({ fail: { put: [GONE] } });
    ok(W.outputs.code === "sent" && W.puts.length === 2 && W.calls.filter(c => c.url.endsWith(":commit")).length === 1 && W.printed.some(l => l.includes("starting over")), "another edit deleted ours: started over, sent once " + W.printed.join(" | "));
    W = await run({ fail: { commit: [GONE, GONE, GONE] } });
    ok(W.outputs.code === "error" && W.prod.every(r => r.versionCodes.join() !== "115") && W.calls.filter(c => c.url.endsWith(":commit")).length === 3, "deleted three times: error, production unchanged");
    W = await run({ tracks: T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2, releaseNotes: NOTES }), A("1.33", 110)]), state: { seen: { "production:115": T0 - 80 * HOUR }, live: { "production:115": T0 - 49 * HOUR }, checked: { 115: T0 } }, fail: { put: [GONE] } }, { EVENT: "schedule" }, ["auto"]);
    ok(W.outputs.code === "full" && W.tg.length === 1, "auto: another edit deleted ours: started over");
    W = await run({}, { VERSION: "1.35" });
    ok(W.outputs.code === "other" && !W.puts.length && W.tg[0]?.text.includes("לא 1.35"), "promote: another version on Alpha than the one meant = not sent");
    W = await run({}, { VERSION: "v1.34" });
    ok(W.outputs.code === "sent", "promote: the version meant");
    W = await run({ fail: { commit: [0], readback: true } });
    ok(W.outputs.code === "error" && W.tg[0]?.text.includes("ייתכן שהשינוי כן נקלט") && !W.tg[0].text.includes("לא השתנה"), "a commit with no answer and no read-back: maybe landed " + W.tg.map(x => x.text));
    W = await run({ fail: { put: [{ status: 404, msg: "Edit not found." }] } });
    ok(W.outputs.code === "sent" && W.printed.some(l => l.includes("starting over")), "a 404 for our edit: started over");
    W = await run({ tracks: T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2, releaseNotes: NOTES }), A("1.33", 110)]), state: { seen: { "production:115": T0 - 80 * HOUR }, live: { "production:115": T0 - 9 * HOUR }, issues: { "115:x": T0 - HOUR } }, fail: { commit: [0], readback: true } }, { EVENT: "schedule" }, ["auto"]);
    ok(W.outputs.code === "error" && W.state.halted?.["production:115"] >= T0 && W.tg[0]?.text.includes("ייתכן"), "auto: a halt Play could not confirm is remembered as a halt " + JSON.stringify(W.state));
    W = await run({ ghost: true });
    ok(W.outputs.code === "error" && W.code === 1 && W.tg[0]?.text.includes("לא מראה את השינוי"), "a commit Play answered but does not show: error " + W.tg.map(x => x.text));
    W = await run({}, { [SECRET]: "" });
    ok(W.outputs.code === "nosecret" && W.calls.length === 0 && W.tg.length === 0, "no secret: nothing");
  });

  await group("auto", async () => {
    const RUN = [A("1.34", 115, "inProgress", { userFraction: 0.2, releaseNotes: NOTES, countryTargeting: { countries: ["IL"], includeRestOfWorld: false } }), A("1.33", 110)], TR = T([A("1.34", 115)], RUN), AUTO = { EVENT: "schedule" };
    // seenH: hours since the watch first saw the rollout; liveH: since this first saw it published; readH: how far back the watch read the data
    const at = (seenH, liveH, x = {}, readH = 0) => ({ seen: seenH == null ? {} : { "production:115": T0 - seenH * HOUR }, ...(liveH == null ? {} : { live: { "production:115": T0 - liveH * HOUR } }),
      checked: { 115: T0 - readH * HOUR }, ...x });
    // in Google's review: nothing, quiet, state untouched
    W = await run({ tracks: TR, life: { 115: "IN_REVIEW" }, state: at(30) }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length && W.tg.length === 0 && W.files["watch.json"] === JSON.stringify(at(30)) && W.printed.some(l => l.includes("in review")), "auto: in review = wait " + W.printed.join(" | "));
    // states that need the owner: told once each
    for (const [st, words] of [["APPROVED_NOT_PUBLISHED", "Publish"], ["NOT_APPROVED", "דחתה"], ["NOT_SENT_FOR_REVIEW", "Send changes for review"]]) {
      W = await run({ tracks: TR, life: { 115: st }, state: at(60) }, AUTO, ["auto"]);
      ok(W.outputs.code === "stuck" && !W.puts.length && W.tg.length === 1 && W.tg[0].text.includes(words) && W.state.said[`production:115:${st}`] === T0, `auto: ${st} told ` + W.tg.map(x => x.text));
      const W3 = await run({ tracks: TR, life: { 115: st }, state: at(60), tgDown: true }, AUTO, ["auto"]);
      ok(W3.outputs.code === "stuck" && W3.code === 1 && !W3.state.said, `auto: ${st} not delivered = not remembered, run red`);
      const W2 = await run({ tracks: TR, life: { 115: st }, state: W.state }, AUTO, ["auto"]);
      ok(W2.outputs.code === "wait" && W2.tg.length === 0, `auto: ${st} not told twice`);
    }
    W = await run({ tracks: TR, life: { 115: "IN_REVIEW" }, state: at(8 * 24) }, AUTO, ["auto"]);
    ok(W.outputs.code === "stuck" && W.tg[0]?.text.includes("יותר מ-7 ימים") && W.state.said["production:115:SLOW"] === T0, "auto: a review of more than 7 days told once");
    // first look at it published: one Telegram, the 48 h start now
    W = await run({ tracks: TR, state: at(30) }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && !W.puts.length && W.tg.length === 1 && W.tg[0].text.includes("אישרה") && W.tg[0].text.includes("20%") && W.state.live["production:115"] === T0 && W.state.seen["production:115"] === T0 - 30 * HOUR, "auto: published = told once, 48 h start " + JSON.stringify(W.state) + W.tg.map(x => x.text));
    W = await run({ tracks: TR, state: at(40, 10) }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length && W.tg.length === 0 && W.printed.some(l => l.includes("38 h to go at 20%")), "auto: waits " + W.printed.join(" | "));
    W = await run({ tracks: TR, state: at(80, 49, {}, 0) }, AUTO, ["auto"]);
    ok(W.outputs.code === "full" && W.puts[0].releases[0].status === "completed" && !("userFraction" in W.puts[0].releases[0]) && !("countryTargeting" in W.puts[0].releases[0]) && W.puts[0].releases[0].releaseNotes
      && W.prod.some(r => r.versionCodes.join() === "115" && r.status === "completed"), "auto: 100% 48 h after published, only known fields " + JSON.stringify(W.puts));
    ok(W.tg.length === 1 && W.tg[0].text.includes("100%"), "auto: told 100%");
    // the crash data not read past the 48 h (the watch failed, or Play's data is late): wait
    W = await run({ tracks: TR, state: at(80, 49, {}, 3) }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length && W.tg.length === 0 && W.printed.some(l => l.includes("crash data was read up to")), "auto: no 100% before the data is read past 48 h " + W.printed.join(" | "));
    W = await run({ tracks: TR, state: { ...at(80, 49), checked: {} } }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length, "auto: no 100% when the watch never read the data");
    // a new issue found after the rollout was sent halts it (also one found while in review, once it is published)
    W = await run({ tracks: TR, state: at(80, 49, { issues: { "115:apps/x/i1": T0 - 2 * HOUR } }, 3) }, AUTO, ["auto"]);
    ok(W.outputs.code === "halted" && W.puts[0].releases[0].status === "halted" && W.puts[0].releases[0].userFraction === 0.2 && !("countryTargeting" in W.puts[0].releases[0]) && W.tg[0]?.text.includes("עצרתי") && W.tg[0].text.includes("20%")
      && W.state.halted["production:115"] === T0 && !W.state.live["production:115"], "auto: a new issue halts, even after 48 h " + W.tg.map(x => x.text) + JSON.stringify(W.state));
    W = await run({ tracks: TR, state: at(30, null, { issues: { "115:apps/x/i1": T0 - 20 * HOUR } }) }, AUTO, ["auto"]);
    ok(W.outputs.code === "halted" && W.tg.length === 1 && W.state.halted["production:115"] === T0, "auto: an issue found in review halts at the first look published");
    W = await run({ tracks: TR, state: at(5, 2, { issues: { "115:apps/x/i1": T0 - 30 * HOUR, "110:apps/x/i2": T0 - HOUR } }) }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length, "auto: an issue found before the rollout (on Alpha), or of another build, does not halt");
    // the first look came after Google published it (a "פרסם" in the evening, the next watch in the morning): what it finds halts
    W = await run({ tracks: TR, state: at(0, null, { issues: { "115:apps/x/i3": T0 } }) }, AUTO, ["auto"]);
    ok(W.outputs.code === "halted", "auto: an issue found on the first look at a published rollout halts it");
    // the watch's state was lost: seen and the issues all start at the reset, nothing of that run halts; a later one does
    W = await run({ tracks: TR, state: { seen: { "production:115": T0 - 8 * HOUR }, issues: { "115:apps/x/i1": T0 - 8 * HOUR }, reset: T0 - 8 * HOUR } }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && !W.puts.length, "auto: after a lost state, what that run found does not halt");
    W = await run({ tracks: TR, state: { seen: { "production:115": T0 - 8 * HOUR }, issues: { "115:apps/x/i1": T0 - 8 * HOUR, "115:apps/x/i4": T0 - HOUR }, reset: T0 - 8 * HOUR } }, AUTO, ["auto"]);
    ok(W.outputs.code === "halted", "auto: after a lost state, a later new issue halts");
    // the owner resumed a halted rollout: the 48 h start again, an issue from before the halt does not halt it again, a newer one does
    const RES = { halted: { "production:115": T0 - 10 * HOUR }, issues: { "115:apps/x/i1": T0 - 12 * HOUR } };
    W = await run({ tracks: TR, state: at(80, null, RES) }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && !W.puts.length && W.tg[0]?.text.includes("חודשה") && W.state.live["production:115"] === T0, "auto: resumed = told, 48 h again " + W.tg.map(x => x.text));
    W = await run({ tracks: TR, state: at(80, 60, RES) }, AUTO, ["auto"]);
    ok(W.outputs.code === "full", "auto: resumed, 48 h with no issue after the halt = 100%");
    W = await run({ tracks: TR, state: at(80, 5, { ...RES, issues: { ...RES.issues, "115:apps/x/i9": T0 - HOUR } }) }, AUTO, ["auto"]);
    ok(W.outputs.code === "halted", "auto: resumed, a newer issue halts again");
    W = await run({ tracks: TR, state: {} }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && W.state.live["production:115"] === T0, "auto: no watch state = the 48 h start now");
    W = await run({ tracks: NORMAL, state: {} }, AUTO, ["auto"]);
    ok(W.outputs.code === "idle" && W.tg.length === 0 && !W.calls.some(c => c.url.includes("/releases")), "auto: no rollout = idle, quiet");
    W = await run({ tracks: TR, state: at(30) }, { ...AUTO, MODE: "dry" }, ["auto"]);
    ok(W.outputs.code === "dry-live" && W.tg.length === 0 && W.files["watch.json"] === JSON.stringify(at(30)), "auto dry: published, state untouched");
    W = await run({ tracks: TR, life: { 115: "NOT_APPROVED" }, state: at(30) }, { ...AUTO, MODE: "dry" }, ["auto"]);
    ok(W.outputs.code === "dry-say" && W.tg.length === 0 && W.files["watch.json"] === JSON.stringify(at(30)), "auto dry: a notice is only printed");
    W = await run({ tracks: TR, state: at(80, 49) }, { ...AUTO, MODE: "dry" }, ["auto"]);
    ok(W.outputs.code === "dry-full" && !W.puts.length && W.tg.length === 0, "auto dry: prints only");
    W = await run({ tracks: TR, state: at(80, 49), fail: { put: [403] } }, AUTO, ["auto"]);
    ok(W.outputs.code === "error" && W.code === 0 && W.tg.length === 1 && W.tg[0].text.includes("שום דבר ב-Production לא השתנה"), "auto error: told, stays green");
    W = await run({ tracks: TR, state: at(80, 49), life: { none: true } }, AUTO, ["auto"]);
    ok(W.outputs.code === "error" && !W.puts.length && W.tg[0]?.text.includes("מצב הסקירה"), "auto: no review state = error, nothing written " + W.tg.map(x => x.text));
    W = await run({ tracks: TR, state: at(80, 49), fail: { life: [403] } }, AUTO, ["auto"]);
    ok(W.outputs.code === "error" && !W.puts.length && W.tg.length === 1 && !W.tg[0].text.includes(PERM_PROD), "auto: review state 403 = error with the read permission " + W.tg.map(x => x.text));
  });

  await group("auto, a release to all users", async () => {
    // FULL or the first release: completed on the track while Google reviews it; followed the same way, its publication told once, nothing written to Play
    const ALL = T([A("1.34", 115)], [A("1.34", 115)]), AUTO = { EVENT: "schedule" }, seen = h => ({ seen: { "production:115": T0 - h * HOUR } });
    W = await run({ tracks: ALL, life: { 115: "IN_REVIEW" }, state: seen(5) }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && !W.puts.length && W.tg.length === 0 && W.files["watch.json"] === JSON.stringify(seen(5)) && W.printed.some(l => l.includes("in review")), "all: in review = wait, quiet " + W.printed.join(" | "));
    W = await run({ tracks: ALL, life: { 115: "APPROVED_NOT_PUBLISHED" }, state: seen(5) }, AUTO, ["auto"]);
    ok(W.outputs.code === "stuck" && !W.puts.length && W.tg[0]?.text.includes("Publish") && W.state.said["production:115:APPROVED_NOT_PUBLISHED"] === T0, "all: a state that needs the owner, told " + W.tg.map(x => x.text));
    W = await run({ tracks: ALL, life: { 115: "APPROVED_NOT_PUBLISHED" }, state: W.state }, AUTO, ["auto"]);
    ok(W.outputs.code === "wait" && W.tg.length === 0, "all: not told twice");
    W = await run({ tracks: ALL, life: { 115: "IN_REVIEW" }, state: seen(8 * 24) }, AUTO, ["auto"]);
    ok(W.outputs.code === "stuck" && W.tg[0]?.text.includes("יותר מ-7 ימים"), "all: a review of more than 7 days told");
    W = await run({ tracks: ALL, state: seen(30) }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && !W.puts.length && !committed(W) && W.tg.length === 1 && W.tg[0].text.includes("Google אישרה את לוחית 1.34, והיא עלתה לכל המשתמשים ב-Production")
      && W.tg[0].text.includes("אין עצירה אוטומטית") && !W.tg[0].text.includes("%") && W.state.live["production:115"] === T0 && W.state.seen["production:115"] === T0 - 30 * HOUR
      && W.printed.includes("published: 1.34 (115) to all users"), "all: published = told once, nothing sent " + W.tg.map(x => x.text) + W.printed.join(" | "));
    W = await run({ tracks: ALL, state: W.state }, AUTO, ["auto"]);
    ok(W.outputs.code === "idle" && W.tg.length === 0 && !W.calls.some(c => c.url.includes("/releases")), "all: told once, then idle");
    // a new crash found by the watch halts nothing here (the watch tells it)
    W = await run({ tracks: ALL, state: { ...seen(30), issues: { "115:apps/x/i1": T0 - HOUR } } }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && !W.puts.length && !committed(W) && W.tg.length === 1 && W.tg[0].text.includes("אישרה"), "all: a new issue halts nothing " + W.outputs.code + W.tg.map(x => x.text));
    // the owner took a rollout halted here to all users in Play Console
    W = await run({ tracks: ALL, state: { ...seen(30), halted: { "production:115": T0 - 5 * HOUR } } }, AUTO, ["auto"]);
    ok(W.outputs.code === "live" && W.tg[0]?.text.includes("חודשה, והיא עלתה לכל המשתמשים") && !W.tg[0].text.includes("אישרה"), "all: after a halt here = resumed " + W.tg.map(x => x.text));
    // not followed: first seen more than 30 days ago (published long ago), seen first by a run that had lost the watch's state, never seen,
    // or under a newer release that is halted
    for (const [name, o] of [["old", { tracks: ALL, state: seen(31 * 24) }], ["after a lost state", { tracks: ALL, state: { seen: { "production:115": T0 }, reset: T0 } }],
      ["never seen", { tracks: ALL, state: {} }], ["under a halted one", { tracks: T([A("1.35", 120)], [A("1.35", 120, "halted", { userFraction: 0.2 }), A("1.34", 115)]), state: seen(5) }]]) {
      W = await run(o, AUTO, ["auto"]);
      ok(W.outputs.code === "idle" && W.tg.length === 0 && !W.calls.some(c => c.url.includes("/releases")), `all, ${name}: idle ` + W.outputs.code);
    }
    W = await run({ tracks: ALL, state: { seen: { "production:115": T0 - HOUR }, reset: T0 - DAY } }, AUTO, ["auto"]);
    ok(W.outputs.code === "live", "all: seen after an older loss of state = followed");
    W = await run({ tracks: ALL, state: seen(30) }, { ...AUTO, MODE: "dry" }, ["auto"]);
    ok(W.outputs.code === "dry-live" && W.tg.length === 0 && W.files["watch.json"] === JSON.stringify(seen(30)) && W.printed.some(l => l.includes("would record as published to all users 1.34 (115)")), "all, dry: state untouched " + W.printed.join(" | "));
    W = await run({ tracks: ALL, state: seen(30), life: { none: true } }, AUTO, ["auto"]);
    ok(W.outputs.code === "error" && !W.puts.length && W.tg[0]?.text.includes("מצב הסקירה"), "all: no review state = error " + W.tg.map(x => x.text));
  });

  await group("router and secrets", async () => {
    const seen = [], settled = [], router = { alert: async (lv, key, text, link, o) => { seen.push({ lv, key, o }); return { delivered: true }; },
      resolve: async p => { settled.push(`${seen.at(-1)?.key}>${p.join("|")}`); return 1; } };
    const { validKey, where } = await import("./alert.mjs");
    await run({ router });
    await run({ router, tracks: T([A("1.33", 110)], [A("1.33", 110)]) });
    await run({ router, fail: { put: [403] } });
    await run({ router, tracks: T([A("1.34", 115)], [A("1.34", 115, "inProgress", { userFraction: 0.2 }), A("1.33", 110)]), state: { seen: { "production:115": T0 - 49 * HOUR }, live: { "production:115": T0 - 49 * HOUR }, issues: { "115:a": T0 } } }, { EVENT: "schedule" }, ["auto"]);
    ok(seen.map(s => s.key.replace(/:[0-9a-f]{12}$/, ":H")).join() === "prod:sent:115,prod:stop:H,prod:fail:access,prod:halt:115" && seen.every(s => s.lv === (/^prod:(sent|stop)/.test(s.key) ? "summary" : "day") && validKey(s.key)), "router: keys " + seen.map(s => s.key + " " + s.lv));
    ok(seen.map(s => s.o.today).join() === "silent,silent,loud,loud" && seen.map(s => where(s.key, s.lv)).join() === "morning,now,ring,ring", "router: only what needs the owner rings " + seen.map(s => where(s.key, s.lv)));
    const OPEN = ">ship:done:|prod:wait:|prod:halt:";
    ok(settled.filter(x => x.endsWith(OPEN)).join() === "prod:sent:115" + OPEN, "router: only a send to Production settles the notices before it " + settled);
    ok(settled.filter(x => !x.endsWith(OPEN)).join() === "prod:sent:115>prod:fail:promote|prod:fail:access,prod:halt:115>prod:fail:auto|prod:fail:access",
      "router: a send closes its failures and access, a halt the rollout check's and access " + settled);
    const S = (cmd, code, mode = "on") => settles({ cmd, code, mode }).join();
    ok(S("auto", "idle") === "prod:fail:auto" && S("auto", "wait") === "prod:fail:auto" && S("auto", "live") === "prod:fail:auto" && S("auto", "stuck") === "prod:fail:auto"
      && S("auto", "full") === "prod:fail:auto,prod:fail:access" && S("auto", "error") === "" && S("auto", "nosecret") === "" && S("auto", "dry-halt") === ""
      && S("auto", "idle", "dry") === "" && S("promote", "busy") === "" && S("promote", "sent", "dry") === "" && settles({ cmd: "promote", code: "sent", mode: "on" }).every(validKey),
      "settles: what each result proves over");
    const told = [], settled2 = [], quiet = { alert: async (lv, key, text, link, o) => { told.push({ lv, key, o }); return { delivered: true }; }, resolve: async p => { settled2.push(p.join("|")); return 1; } };
    await run({ router: quiet, tracks: T([A("1.34", 115)], [A("1.34", 115)]), state: { seen: { "production:115": T0 - HOUR } } }, { EVENT: "schedule" }, ["auto"]);
    ok(told.length === 1 && told[0].key === "prod:live:115" && told[0].lv === "day" && told[0].o.today === "silent" && told[0].o.outcome === "self" && validKey(told[0].key) && where(told[0].key, told[0].lv) === "now" && settled2.join() === "ship:done:|prod:wait:|prod:halt:,prod:fail:auto",
      "router: a release to all users published = prod:live, quiet, settles the Alpha notices " + JSON.stringify(told) + settled2);
    // what waits: a press or a fix rings, Google's own slowness and a state the bot does not know do not
    const wait = l => compose({ cmd: "auto", mode: "on", code: "stuck", vn: "1.34", vc: 115, life: l });
    ok(["NOT_APPROVED", "APPROVED_NOT_PUBLISHED", "NOT_SENT_FOR_REVIEW", "DRAFT"].every(l => where(wait(l).key, wait(l).level) === "ring" && wait(l).text.includes("👉")) && ["SLOW", "SOMETHING_NEW"].every(l => where(wait(l).key, wait(l).level) === "morning" && wait(l).text.includes("👌")),
      "what waits for the owner rings, the rest is in the morning message");
    ok(["sent", "live", "full", "halted"].map(c => where(compose({ code: c, vn: "1.34", vc: 115 }).key, compose({ code: c, vn: "1.34", vc: 115 }).level)).join() === "morning,now,morning,ring", "one release: sent and 100% in the morning, live at once, a halt rings");
    W = await run();
    const all = [...W.printed, ...W.sums, ...Object.values(W.outputs), ...W.tg.map(x => x.text)].join("\n");
    ok(![TOKEN, TG, "PRIVATE KEY", SA.client_email].some(x => all.includes(x)), "secrets stay out of the output");
  });

  Object.assign(IO, saved); globalThis.fetch = realFetch;
  for (const f of fails) IO.out("FAIL " + f);
  IO.out(fails.length ? `selftest: ${fails.length} failed` : "selftest: all passed");
  return fails.length ? 1 : 0;
}

if (process.argv[1] && process.argv[1].endsWith("play-production.mjs")) process.exit(await cli(process.argv.slice(2)));
