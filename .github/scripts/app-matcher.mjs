// The app's model recall matcher, taken from index.html so the scripts that check it (recall-probe, recall-health) run the app's own code:
// the block "which rows of the maker's recall list are this model's" with brandModels before it, plus the helpers they read
// (num, empty, and the maker-name helpers COUNTRIES … canonMake that brandModels uses to group a brand's register codes).
import fs from "node:fs";
function source(file){
  const html = fs.readFileSync(file, "utf8");
  const at = (k, from = 0) => { const i = html.indexOf(k, from); if (i < 0) throw new Error("not in index.html: " + k); return i; };
  const line = k => { const i = at(k); return html.slice(i, html.indexOf("\n", i)); };
  const makers = html.slice(at("const COUNTRIES = ["), at("const rowMake ="));
  const block = html.slice(at("const norm = s =>"), at("/* ---------- static model catalogue"));
  return {html, at, line, src: [line("const empty = v =>"), line("const num = v =>"), makers, block].join("\n")};
}
export function appMatcher(file = "index.html") {
  return new Function(source(file).src + "\nreturn {matchModelRecalls, brandModels, recallParse, recallCar};")();
}
// The same and what stands around it on the car's page: the models and years the ministry's per-car list adds (learnedRecalls, l = a maker's links, r/<maker>.json),
// one entry per defect (recallKey), and the words a recall is told with (new-recalls.mjs, the phone's alert on a new recall)
export function appRecalls(file = "index.html") {
  const {html, at, line, src} = source(file), part = (a, b) => html.slice(at(a), at(b));
  const more = [part("const linkKey = v =>", "/* the model recall history of a car"), part("const REC_ABBR = ", "const REC_TOLD = "), line("const FAULT_WORDS = "), line("const sysWord = "), line("const recallKey = ")].join("\n");
  return new Function(src + "\n" + more + `
return {recallKey, recText, sysWord, recallBuildFrom, recallsOf: (rows, l, v, meta, w) => learnedRecalls(rows, l, v, matchModelRecalls(rows, v, brandModels(meta, v), w))};`)();
}
