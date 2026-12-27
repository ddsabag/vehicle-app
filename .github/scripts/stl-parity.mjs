// The phone's daily check matches settlements in Java (android/.../SettlementMatch.java) on the page's summary of a car (stlCar in
// index.html), while the car's page matches them in JavaScript (stlCompile + settlementsFor). This builds cars from the model catalogue
// (every model, every year around its range, with varied colour, fuel, trim, engine size and factory, plus cars with missing fields, personal
// imports and cars off the road), runs both matches on each and fails on any difference, so a new pattern in settlements.json that Java
// reads differently is caught before it ships.
//   node .github/scripts/stl-parity.mjs [settlements.json]
// Needs javac/java and the org.json jar (JSON_JAR; else it is downloaded from Maven Central into the temp folder).
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {execFileSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {normS} from "./settlements.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const grab = (re, what) => { const m = html.match(re); if (!m) throw new Error(`index.html has no ${what}`); return m[1]; };
const num = new Function(`return (${grab(/^const num = (v => .*);$/m, "num")});`)();
const stlCompile = new Function("num", grab(/\/\* stl-compile \*\/([\s\S]*?)\/\* \/stl-compile \*\//, "stl-compile block") + "\nreturn stlCompile;")(num);
const makerOnly = D => D.make;   // the page joins the register's maker names; here the catalogue's maker stands for them on both sides
const stlCc = new Function("num", grab(/^(function stlCc\(D\)\{.*\})$/m, "stlCc") + "\nreturn stlCc;")(num);
const stlCar = new Function("normS", "num", "makerOnly", "stlCc", grab(/(function stlCar\(D\)\{[\s\S]*?\n\})\n/, "stlCar") + "\nreturn stlCar;")(normS, num, makerOnly, stlCc);

const file = process.argv[2] || path.join(ROOT, "settlements.json");
const items = JSON.parse(fs.readFileSync(file, "utf8")).items;
const list = items.map(stlCompile).filter(Boolean);
// settlementsFor in index.html itself, on a car without the page around it (the compiled file stands for the page's SETTLEMENTS)
const settlementsFor = new Function("SETTLEMENTS", "normS", "num", "makerOnly", "isDemo", "stlCc", grab(/(function settlementsFor\(D\)\{[\s\S]*?\n\})\n/, "settlementsFor") + "\nreturn settlementsFor;")(list, normS, num, makerOnly, () => false, stlCc);
const pageMatch = D => settlementsFor(D).map(s => s.id);

// cars: each catalogue model in each year from a year before its range to a year after, two variants per year (a fixed pseudo-random pick)
let seed = 7;
const rnd = a => a[(seed = (seed * 1103515245 + 12345) >>> 0) % a.length];
const COLORS = ["לבן", "לבן שנהב", "שחור", "כסף מטלי", "אפור", undefined];
const FUELS = ["בנזין", "דיזל", "חשמל", "היברידי", "חשמל/בנזין", undefined];
const TRIMS = ["", "PREMIUM", "HYBRID", "TYPE R", "Hybrid Plus", undefined];
const CCS = [undefined, "", 0, 998, "1,598", 1995, 2400, 2999, 3500];
// the month on the road an entry's `age` counts from: early and late in the model year, a year before and after it, and months no car has
const ROADS = y => [`${y}-1`, `${y}-06`, `${y}-12`, `${y + 1}-2`, `${y - 1}-11`, `${y + 2}-7`, `${y - 5}-3`, `${y}-0`, `${y}-13`, `${y}`, "", null, undefined, `${y}03`];
const cars = [];
for (const [maker, model, from, to] of JSON.parse(fs.readFileSync(path.join(ROOT, "models.json"), "utf8")).rows) {
  for (let y = Math.max(1990, from - 1); y <= Math.min(2027, to + 1); y++) for (let k = 0; k < 2; k++) {
    cars.push({make: maker, v: {kinuy_mishari: model, degem_nm: rnd(["", model.split(" ")[0], undefined]), shnat_yitzur: rnd([y, String(y)]), tzeva_rechev: rnd(COLORS), sug_delek_nm: rnd(FUELS), ramat_gimur: rnd(TRIMS), nefach_manoa: rnd(CCS), tozeret_nm: rnd([maker, maker + " סלובקיה", undefined]), moed_aliya_lakvish: rnd(ROADS(y))}});
  }
}
// each entry's own names (pickups and other models the private-car catalogue lacks), every year 2005-2027 with every fuel
const lits = p => String(p || "").replace(/\(\?<?[=!][^)]*\)/g, "").replace(/[\^$()?\\.]/g, "").split("|").filter(Boolean);
for (const e of items) for (const mk of lits(e.mk).slice(0, 2)) for (const md of [...new Set([...lits(e.md), ...(e.m || []).flatMap(a => lits(a.md))])].slice(0, 8).concat([""])) {
  for (let y = 2005; y <= 2027; y++) for (const f of FUELS) cars.push({make: mk, v: {kinuy_mishari: md, shnat_yitzur: y, tzeva_rechev: rnd(COLORS), sug_delek_nm: f, ramat_gimur: rnd(TRIMS), nefach_manoa: rnd(CCS), tozeret_nm: rnd([mk + " סלובקיה", mk + " ד. קוריאה", "", undefined]), moed_aliya_lakvish: rnd(ROADS(y))}});
  // the same car as a personal import and off the road: neither side may match it (the phone has no summary of it)
  cars.push({make: mk, importKind: "יבוא אישי · משומש", v: {kinuy_mishari: md, shnat_yitzur: (e.y || [2018])[0]}}, {make: mk, isCancelled: true, v: {kinuy_mishari: md, shnat_yitzur: (e.y || [2018])[0]}});
}
// an entry with an age: every month on the road around its limit, in the years it takes
for (const e of items.filter(e => e.age)) for (const mk of lits(e.mk).slice(0, 2)) for (const md of [...new Set([...lits(e.md), ...(e.m || []).flatMap(a => lits(a.md))])].slice(0, 3).concat([""])) {
  const now = new Date(), n = now.getFullYear() * 12 + now.getMonth() - e.age * 12;
  for (let k = n - 14; k <= n + 14; k++) for (const d of [0, -1, 1]) cars.push({make: mk, v: {kinuy_mishari: md, shnat_yitzur: Math.floor(k / 12) + d, sug_delek_nm: rnd(FUELS), moed_aliya_lakvish: `${Math.floor(k / 12)}-${k % 12 + 1}`}});
}
// a car on the road has no engine size in its own row: the size comes from the model register (D.w.nefah_manoa), or from nowhere
for (const e of items.filter(e => e.cc)) for (const mk of lits(e.mk).slice(0, 2)) for (const md of [...new Set([...lits(e.md), ...(e.m || []).flatMap(a => lits(a.md))])].slice(0, 4).concat([""])) {
  for (let y = (e.y || [2015])[0] - 1; y <= (e.y || [2015, 2020])[1] + 1; y++) for (const cc of [undefined, 0, 999, 1197, "1,395", 1498, 1984, 2995]) {
    cars.push({make: mk, v: {kinuy_mishari: md, shnat_yitzur: y, sug_delek_nm: "בנזין"}, w: cc === undefined ? undefined : {nefah_manoa: cc}});
    cars.push({make: mk, v: {kinuy_mishari: md, shnat_yitzur: y, sug_delek_nm: "בנזין", nefach_manoa: 1395}, w: {nefah_manoa: cc}});   // the car's own size wins
  }
}
// every way through a pattern (a few hundred at most): the names and the type codes a rule itself speaks of, so that each of its branches meets a
// car, on both sides of its years and engine sizes (27.12.2026: rules by type code, where no name of the catalogue reaches them)
const MANY = 700;
const ways = src => {
  let i = 0; const s = String(src || ""), cut = l => [...new Set(l)].slice(0, MANY), mul = (a, b) => cut(a.flatMap(x => b.map(y => x + y)));
  const cls = () => { let t = ""; while (s[i] !== "]") t += s[i++]; i++;
    if (t[0] === "^") return [["Q", "7", "א"].find(c => !t.includes(c))];
    return [...t.replace(/(.)-(.)/g, "$1$2")]; };
  const alt = () => { let out = [], seq = [""];
    while (i < s.length && s[i] !== ")") {
      let a; const c = s[i++];
      if (c === "|") { out.push(...seq); seq = [""]; continue; }
      if (c === "(") { const look = /^\?<?[=!]/.test(s.slice(i)); if (s[i] === "?") i += s[i + 1] === ":" ? 2 : 0; a = alt(); i++; if (look) a = [""]; }
      else if (c === "[") a = cls();
      else if (c === "\\") a = [{d: "7", w: "A", b: "", s: " "}[s[i]] ?? s[i]], i++;
      else a = c === "." ? ["5"] : c === "^" || c === "$" ? [""] : [c];
      if (s[i] === "?" || s[i] === "*") { i++; a = [...a, ""]; } else if (s[i] === "+") i++;
      seq = mul(seq, a);
    }
    return cut([...out, ...seq]); };
  return alt().filter(Boolean);
};
for (const e of items) for (const a of [{md: e.md, y: e.y}, ...(e.m || [])]) for (const w of ways(a.md)) {
  const y = a.y || e.y || [2016, 2022], cc = e.cc || [0, 0];
  for (const [k, [year, size]] of [[y[0] - 1, cc[1]], [y[0], cc[0]], [y[1], cc[1]], [y[1] + 1, cc[0]], [y[1], cc[0] - 1], [y[1], cc[1] + 1], [y[0], undefined]].entries()) {
    const v = {shnat_yitzur: year, tzeva_rechev: "לבן", sug_delek_nm: "בנזין", ramat_gimur: k % 2 ? "HYBRID" : "TYPE R", tozeret_nm: lits(e.mk)[0] + " סלובקיה", moed_aliya_lakvish: `${year}-7`};
    cars.push({make: lits(e.mk)[0], v: {...v, kinuy_mishari: k % 2 ? w : "", degem_nm: k % 2 ? "" : w, nefach_manoa: size}});
    if (k < 3) cars.push({make: lits(e.mk)[0], v: {...v, kinuy_mishari: "X", degem_nm: "-" + w, sug_delek_nm: "דיזל"}, w: {nefah_manoa: size}});
  }
}
// missing fields: no year, no names, nothing but the maker
for (const [maker, model] of JSON.parse(fs.readFileSync(path.join(ROOT, "models.json"), "utf8")).rows.filter((r, i) => i % 50 === 0)) {
  cars.push({make: maker, v: {kinuy_mishari: model}}, {make: maker, v: {shnat_yitzur: 2020}}, {make: maker, v: {}});
}
const cases = cars.map(D => ({car: JSON.parse(JSON.stringify(stlCar(D))), expect: pageMatch(D)}));   // through JSON, as localStorage and the bridge carry it

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stl-parity-"));
fs.writeFileSync(path.join(tmp, "cases.json"), JSON.stringify(cases));
let jar = process.env.JSON_JAR;
if (!jar) {
  jar = path.join(tmp, "json.jar");
  execFileSync("curl", ["-sSfL", "--retry", "3", "-o", jar, "https://repo.maven.apache.org/maven2/org/json/json/20240303/json-20240303.jar"]);
}
const src = path.join(ROOT, "android/app/src/main/java/com/ddsabag/pratirechev/SettlementMatch.java");
const pkg = path.join(tmp, "src/com/ddsabag/pratirechev");
fs.mkdirSync(pkg, {recursive: true});
fs.copyFileSync(src, path.join(pkg, "SettlementMatch.java"));
fs.writeFileSync(path.join(pkg, "StlParity.java"), `package com.ddsabag.pratirechev;
import org.json.*;
import java.nio.file.*;
import java.util.*;
public class StlParity {
  public static void main(String[] a) throws Exception {
    List<SettlementMatch.Entry> list = SettlementMatch.compile(new JSONObject(Files.readString(Path.of(a[0]))).getJSONArray("items"));
    JSONArray cases = new JSONArray(Files.readString(Path.of(a[1])));
    String today = new java.text.SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
    int year = Calendar.getInstance().get(Calendar.YEAR), bad = 0;
    System.out.println("java: " + list.size() + " entries compiled");
    if (list.size() != Integer.parseInt(a[2])) { System.out.println("DIFF the page compiled " + a[2] + " entries"); bad++; }
    for (int i = 0; i < cases.length(); i++) {
      JSONObject c = cases.getJSONObject(i);
      List<String> got = new ArrayList<>();
      for (SettlementMatch.Entry e : SettlementMatch.match(list, c.isNull("car") ? null : c.getJSONObject("car"), today, year)) got.add(e.id);
      List<String> want = new ArrayList<>();
      JSONArray w = c.getJSONArray("expect");
      for (int k = 0; k < w.length(); k++) want.add(w.getString(k));
      // no summary (a personal import, a car off the road): the worker skips the car, so the page must not match it either
      if (!got.equals(want) && bad++ < 15) System.out.println("DIFF " + c.opt("car") + " page=" + want + " java=" + got);
    }
    System.out.println("java: " + cases.length() + " cars, " + bad + " differences");
    System.exit(bad == 0 ? 0 : 1);
  }
}
`);
const out = path.join(tmp, "classes");
execFileSync("javac", ["-encoding", "UTF-8", "-d", out, "-cp", jar, path.join(pkg, "SettlementMatch.java"), path.join(pkg, "StlParity.java")], {stdio: "inherit"});
const matched = new Set(cases.flatMap(c => c.expect)), unused = list.filter(s => !matched.has(s.id)).map(s => s.id);
console.log(`page: ${list.length} of ${items.length} entries compiled, ${cases.length} cars, ${cases.filter(c => c.expect.length).length} with a match` + (unused.length ? `; no test car matched ${unused.join(", ")}` : ""));
if (list.length !== items.length) { console.log("::error::stl-parity: the page compiled fewer entries than the file has"); process.exitCode = 1; }
try {
  execFileSync("java", ["-Dfile.encoding=UTF-8", "-Dstdout.encoding=UTF-8", "-Dsun.stdout.encoding=UTF-8", "-cp", `${out}${path.delimiter}${jar}`, "com.ddsabag.pratirechev.StlParity", file, path.join(tmp, "cases.json"), String(list.length)], {stdio: "inherit"});
} catch {
  console.log("::error::stl-parity: the phone's settlement match (SettlementMatch.java) differs from the page's");
  process.exitCode = 1;
}
fs.rmSync(tmp, {recursive: true, force: true});
