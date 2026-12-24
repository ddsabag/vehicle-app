// Probe (not for main): the journeys test in Safari's engine of iOS 15.4 and 16.0, on this branch's page. Run through inspect.yml of this branch
import { spawn } from "node:child_process"; import fs from "node:fs";
fs.mkdirSync("out", { recursive: true });
const FILTER = (process.env.QUERIES || "").match(/filter=([^;]+)/)?.[1] || "/web-390/light";
const run = (v) => new Promise((ok) => {
  const t0 = Date.now(); let o = "";
  const cmd = `mkdir -p /x && cd /x && npm init -y >/dev/null 2>&1 && npm i --no-audit --no-fund playwright@${v} >/dev/null 2>&1; cd /w && node -v && NODE_PATH=/x/node_modules timeout 1500 node .github/scripts/ui-flows.cjs --engine webkit --no-sweep --filter '${FILTER}' --out /tmp/uf; cp /tmp/uf/findings.json /o/findings-${v}.json`;
  const p = spawn("docker", ["run", "--rm", "--ipc=host", "-v", `${process.cwd()}:/w:ro`, "-v", "/w/node_modules", "-v", `${process.cwd()}/out:/o`, "-w", "/w", `mcr.microsoft.com/playwright:v${v}-focal`, "bash", "-c", cmd]);
  p.stdout.on("data", (d) => (o += d)); p.stderr.on("data", (d) => (o += d));
  p.on("close", (code) => { console.log(`==== Playwright ${v}, exit ${code}, ${Math.round((Date.now() - t0) / 1000)} s`); const L = o.split("\n").filter((l) => !/^(\S+: )?(Pulling|Waiting|Verifying|Download|Pull complete|Digest|Status)/.test(l)); console.log(L.filter((l) => /error::|^ui-flows|^v\d|Error/.test(l)).slice(0, 80).join("\n").replace(/::error::/g, "BLOCK ")); if (!L.some((l) => /^ui-flows.*blocking/.test(l))) console.log("TAIL\n" + L.slice(-45).join("\n").slice(-5000)); console.log(`warnings: ${L.filter((l) => /^::warning/.test(l)).length} distinct`); console.log(L.filter((l) => /^::warning/.test(l)).slice(0, 40).join("\n").replace(/::warning::/g, "warn ")); ok(); });
});
await Promise.all(["1.20.0", "1.25.0"].map(run));
