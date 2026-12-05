// One-off (data thread, weekend audit 5.12.2026, W1): the daily truth audit's own reader on a larger sample, reviewed by the data thread
// instead of the API. site-data-audit.mjs opens each car in this checkout's index.html like a user, compares the page with the ministry's raw
// rows by its fixed rules, and with DEEP_OUT writes one plate-free file per car (the page's text, the rows, what the rules found). The seed is
// drawn here and never printed. Its own output (plates masked) and the car files are encrypted with .github/seo-data.pub.pem before anything
// is written to out/; the log prints counts only. Two halves run in parallel with different seeds (HALF=a|b), each under the audit's own
// rate limit of the shared one-minute window.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { encrypt } from "./camp-data.mjs";

const half = /^[ab]$/.test(process.env.HALF || "") ? process.env.HALF : "a";
const N = Number(process.env.N || 110), RARE = Number(process.env.RARE || 25), MIN = Number(process.env.MINUTES || 165);
const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "w1-"));
const carsDir = path.join(tmp, "cars"), file = path.join(tmp, "audit.txt");
fs.mkdirSync(carsDir, { recursive: true });
const seed = String(crypto.randomInt(1e9));
const fd = fs.openSync(file, "w");
const code = await new Promise(res => {
  const p = spawn(process.execPath, [path.join(".github", "scripts", "site-data-audit.mjs")],
    { env: { ...process.env, QUERIES: `seed=${seed};n=${N};rare=${RARE};minutes=${MIN};makers=0`, DEEP_OUT: carsDir }, stdio: ["ignore", fd, fd] });
  p.on("close", res); p.on("error", () => res(-1));
});
fs.closeSync(fd);
const audit = fs.readFileSync(file, "utf8");
const list = fs.readdirSync(carsDir).filter(f => /^c\d+\.json$/.test(f)).sort();
const cars = {};
for (const f of list) { try { cars[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(carsDir, f), "utf8")); } catch { cars[f] = { unreadable: true }; } }
const out = { at: new Date().toISOString(), half, exit: code, audit, cars };
console.log(`half ${half}: audit exit ${code}, ${list.length} car files, ${audit.split("\n").length} log lines`);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync(`out/w1-${half}.enc.json`, JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
fs.rmSync(tmp, { recursive: true, force: true });
console.log("written encrypted");
