// Opens every importer recall-check page the app links to (IMPORTER_RECALL in index.html) and prints what came back: status, final address, title.
// Nothing about a car is sent.
import fs from "node:fs";
const src = fs.readFileSync("index.html", "utf8");
const list = new Function(src.match(/const IMPORTER_RECALL = \[[\s\S]*?\n\];/)[0] + "\nreturn IMPORTER_RECALL;")();
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const seen = new Set();
const one = async e => {
  let out = "";
  for (let i = 0; i < 2; i++) {
    try {
      const r = await fetch(e.url, {headers: {"User-Agent": UA, "Accept-Language": "he-IL,he;q=0.9", Accept: "text/html,*/*"}, redirect: "follow", signal: AbortSignal.timeout(30000)});
      const t = await r.text(), title = (t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "";
      out = `${r.status}\t${r.url === e.url ? "same address" : "-> " + r.url}\t${t.length} bytes\t${title.replace(/\s+/g, " ").trim().slice(0, 90)}\t${/ריקול|recall|קריא(?:ה|ות) (?:חוזרת|חוזרות|שירות|לתיקון)|שלדה/i.test(t) ? "names a recall" : "no recall word in the page's code"}`;
      if (r.status < 500) break;
    } catch (x) { out = "no answer\t" + (x.cause && x.cause.code || x.name || x.message); }
  }
  return `${e.name}\t${e.url}\t${out}`;
};
const uniq = list.filter(e => !seen.has(e.url) && seen.add(e.url));
for (const l of await Promise.all(uniq.map(one))) console.log(l);
