// Probe (not for main): before and after pictures in the engine of iOS 15.4
import { execSync } from "node:child_process"; import fs from "node:fs";
fs.mkdirSync("out", { recursive: true }); execSync("git fetch -q origin main --depth=1 && git show FETCH_HEAD:index.html > out/index-main.html", { stdio: "inherit" });
console.log(execSync(`docker run --rm --ipc=host -v "$PWD:/w:ro" -v /w/node_modules -v "$PWD/out:/o" -w /w mcr.microsoft.com/playwright:v1.23.4-focal bash -c "mkdir /x && cd /x && npm init -y >/dev/null && npm i --no-audit --no-fund playwright@1.23.4 >/dev/null && cd /w && NODE_PATH=/x/node_modules node .github/scripts/cap-old.cjs"`, { maxBuffer: 1 << 24 }).toString());
fs.rmSync("out/index-main.html");
