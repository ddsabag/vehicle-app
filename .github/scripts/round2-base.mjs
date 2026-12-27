// Side branch only. The first baseline of the monthly count (model-count.mjs), run on the files of the version's branch as they stand in round2-tree/.
import {execFileSync} from "node:child_process";
import fs from "node:fs";
const at = new URL("./round2-tree/", import.meta.url).pathname, out = process.cwd() + "/out";
fs.mkdirSync(out, {recursive: true});
const log = execFileSync("node", [".github/scripts/model-count.mjs", "model-names.json", out + "/model-count.json", out + "/model-count.txt"], {cwd: at, encoding: "utf8", maxBuffer: 1 << 26, stdio: ["ignore", "pipe", "inherit"]});
for (const l of log.trim().split("\n")) console.log("SCRIPT " + l);
const st = fs.readFileSync(out + "/model-count.json", "utf8"); console.log("SCRIPT state file", st.length, "letters,", JSON.parse(st).names.length, "names,", Object.keys(JSON.parse(st).gaps).length, "pages with a gap");
console.log("SCRIPT message:", fs.existsSync(out + "/model-count.txt") ? fs.readFileSync(out + "/model-count.txt", "utf8").replace(/\n/g, " / ") : "none");
