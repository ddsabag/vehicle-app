// The code that the page takes from jsDelivr (the picture maker, the readers of a photo and of a document) is held to a fingerprint: LIB_SRI for a script tag,
// SEALS for a file that runs in a worker (index.html). This reads them from the page.
//   node .github/scripts/sri.mjs --offline    every .js address on jsDelivr has a fingerprint (Alert router check runs it)
//   node .github/scripts/sri.mjs              also downloads each file and compares: a fingerprint that is wrong turns the reader off for everybody. The container
//                                             cannot reach jsDelivr, so after a new version of a library: Inspect datasets, script=sri.mjs, on the branch
// To get the fingerprint of a new file, put its address with any text in place of the fingerprint and run it: the right one is printed.
import { createHash } from "node:crypto";
import fs from "node:fs";
const html = fs.readFileSync(new URL("../../index.html", import.meta.url), "utf8"), block = (a, b) => { const i = html.indexOf(a); if (i < 0) throw new Error("not in index.html: " + a); return html.slice(i, html.indexOf(b, i)); };
const { LIBS, LIB_FALLBACK, LIB_SRI, SEALS } = new Function(block("const LIBS = {", "const sealedFiles") + block("const LIB_FALLBACK", "const scriptCache") + "return {LIBS, LIB_FALLBACK, LIB_SRI, SEALS};")();
const held = new Map(Object.entries(SEALS)); for (const [k, u] of [...Object.entries(LIBS), ...Object.entries(LIB_FALLBACK)]) if (/^https:/.test(u)) held.set(u, LIB_SRI[k]);
let bad = 0;
for (const u of new Set(html.match(/https:\/\/cdn\.jsdelivr\.net\/npm\/[^"'`\s)]+\.js(?=["'`])/g))) if (!/^sha384-[\w+/]{64}$/.test(held.get(u) || "")) { bad++; console.log(`::error::no fingerprint in index.html for ${u}`); }
console.log(`${held.size} files from jsDelivr, ${bad} without a fingerprint`);
if (!process.argv.includes("--offline")) for (const [u, sri] of held) {
  const r = await fetch(u), b = Buffer.from(await r.arrayBuffer()), now = "sha384-" + createHash("sha384").update(b).digest("base64"), ok = r.ok && now === sri; if (!ok) bad++;
  console.log(`${ok ? "ok   " : "WRONG"} ${u.replace("https://cdn.jsdelivr.net/npm/", "")} ${b.length} bytes, answered ${r.status}, ${now}${ok ? "" : ` and not ${sri}`}`);
}
process.exit(bad ? 1 : 0);
