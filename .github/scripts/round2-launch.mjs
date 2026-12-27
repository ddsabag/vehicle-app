// Side branch only. Round 2, 27.12.2026: the mended launch bot against the importers' own sites, as its daily run will do. It writes only to this machine; the counts and the
// pages it found are printed.
import {execFileSync} from "node:child_process"; import fs from "node:fs";
const say = (...a) => console.log("SCRIPT", ...a);
for (let i = 1; i <= 4; i++) { const t = execFileSync("node", [".github/scripts/launch-detect.mjs"], {encoding: "utf8", timeout: 600000}); for (const l of t.split("\n")) if (/^(official|calendar|tidy|ministry)/.test(l)) say(`run ${i}: ${l.slice(0, 300)}`); }
const J = JSON.parse(fs.readFileSync("magazine/launches.json", "utf8")); for (const r of J.launches) if (!["known", "published"].includes(r.status)) say(`${r.status} | ${r.maker} ${r.model} | ${r.source_url || "-"} | ${r.expected || "-"} | ${r.reason || ""}`.slice(0, 330));
