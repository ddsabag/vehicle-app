// One-off (data thread, weekend audit 5.12.2026, W3): the daily truth audit's own reader on cars that HAVE an open recall. Plates are drawn
// here, on the runner, at random rows of the ministry's per-car list of unfixed cars (36bf1404), and handed to site-data-audit.mjs in a file in
// the runner's temp (PLATES_FILE, a hook on this probe branch only); they are never printed or written anywhere else. The audit opens each car
// in this checkout's index.html like a user and compares the page with the raw rows by its fixed rules; with DEEP_OUT it writes one plate-free
// file per car. Its output (plates masked) and the car files are encrypted with .github/seo-data.pub.pem before anything is written to out/;
// the log prints counts only. HALF=a|b draw different rows; each half keeps the audit's own rate limit.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { encrypt } from "./camp-data.mjs";

const half = /^[ab]$/.test(process.env.HALF || "") ? process.env.HALF : "a";
const K = Number(process.env.K || 75), MIN = Number(process.env.MINUTES || 120);
const PER_CAR = "36bf1404-0be4-49d2-82dc-2f1ead4a8b93", API = "https://data.gov.il/api/3/action/datastore_search";
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function search(params, tries = 4) {
  for (let i = 0; i < tries; i++) {
    await sleep(1100);   // about 55 requests a minute, under the audit's own limit, before the audit starts
    try {
      const r = await fetch(API + "?" + new URLSearchParams(params), { headers: { "User-Agent": "luchit-probe/1.0" }, signal: AbortSignal.timeout(60000) });
      const j = await r.json().catch(() => null);
      if (r.ok && j && j.success) return j.result;
    } catch {}
    await sleep(4000 * (i + 1));
  }
  return null;
}
const tmp = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP || os.tmpdir(), "rc-"));
const carsDir = path.join(tmp, "cars"), file = path.join(tmp, "audit.txt"), platesFile = path.join(tmp, "plates.txt");
fs.mkdirSync(carsDir, { recursive: true });
const head = await search({ resource_id: PER_CAR, limit: "0" });
const total = head ? head.total : 0;
const plates = new Set(); let asked = 0;
// the two halves draw from different random streams; a plate listed for several recalls is one car
while (total && plates.size < K && asked < K * 2) {
  asked++;
  const r = await search({ resource_id: PER_CAR, limit: "1", offset: String(crypto.randomInt(total)), fields: "MISPAR_RECHEV" });
  const p = r && r.records[0] ? String(r.records[0].MISPAR_RECHEV ?? "").replace(/\D/g, "") : "";
  if (p) plates.add(p);
}
fs.writeFileSync(platesFile, [...plates].join("\n"));
console.log(`half ${half}: per-car list rows ${total}, drew ${plates.size} cars in ${asked} reads`);
const fd = fs.openSync(file, "w");
const code = await new Promise(res => {
  const p = spawn(process.execPath, [path.join(".github", "scripts", "site-data-audit.mjs")],
    { env: { ...process.env, QUERIES: `seed=${crypto.randomInt(1e9)};n=0;rare=0;minutes=${MIN};makers=0`, DEEP_OUT: carsDir, PLATES_FILE: platesFile }, stdio: ["ignore", fd, fd] });
  p.on("close", res); p.on("error", () => res(-1));
});
fs.closeSync(fd);
const audit = fs.readFileSync(file, "utf8");
const list = fs.readdirSync(carsDir).filter(f => /^c\d+\.json$/.test(f)).sort();
const cars = {};
for (const f of list) { try { cars[f.replace(/\.json$/, "")] = JSON.parse(fs.readFileSync(path.join(carsDir, f), "utf8")); } catch { cars[f] = { unreadable: true }; } }
const out = { at: new Date().toISOString(), half, exit: code, perCarRows: total, drawn: plates.size, audit, cars };
console.log(`half ${half}: audit exit ${code}, ${list.length} car files, ${audit.split("\n").length} log lines`);
fs.mkdirSync("out", { recursive: true });
fs.writeFileSync(`out/rc-${half}.enc.json`, JSON.stringify(encrypt(out, fs.readFileSync(".github/seo-data.pub.pem", "utf8"))));
fs.rmSync(tmp, { recursive: true, force: true });
console.log("written encrypted");
