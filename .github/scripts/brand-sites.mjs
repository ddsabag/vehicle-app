// One-off: which sites do the importers themselves link to for each brand they sell? Reads the home pages of the importers the app already links to
// (IMPORTER_RECALL in index.html) and prints the other hosts they link to, then opens each host once: status, title, number of sitemap addresses.
import fs from "node:fs";
const src = fs.readFileSync("index.html", "utf8");
const list = new Function(src.match(/const IMPORTER_RECALL = \[[\s\S]*?\n\];/)[0] + "\nreturn IMPORTER_RECALL;")();
const UA = "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36";
const get = async (u, ms = 25000) => { const r = await fetch(u, {headers: {"User-Agent": UA, "Accept-Language": "he-IL,he;q=0.9", Accept: "text/html,*/*"}, redirect: "follow", signal: AbortSignal.timeout(ms)}); return {s: r.status, u: r.url, t: await r.text()}; };
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
const SKIP = /google|facebook|instagram|youtube|tiktok|linkedin|twitter|whatsapp|wa\.me|waze|apple\.com|play\.|goo\.gl|bit\.ly|cloudflare|jquery|gstatic|w3\.org|schema\.org|gov\.il|t\.me|nagich|enable|userway|equalweb/;
const homes = [...new Set(list.map(e => { const u = new URL(e.url); return u.hostname.startsWith("recall.") ? "https://www." + u.hostname.split(".").slice(1).join(".") + "/" : u.origin + "/"; }))].concat(["https://www.mct.co.il/", "https://www.carasso.co.il/", "https://www.colmobil.co.il/", "https://www.championmotors.co.il/", "https://www.freesbe.com/", "https://www.samelet.com/", "https://www.uti.co.il/"]);
const found = new Map();
await Promise.all([...new Set(homes)].map(async h => {
  try { const {s, u, t} = await get(h); const outs = new Map();
    for (const m of t.matchAll(/<a\b[^>]*href="(https?:\/\/[^"#]+)"[^>]*>([\s\S]*?)<\/a>/gi)) { const o = host(m[1]); if (!o || o === host(h) || SKIP.test(o)) continue; const txt = (m[2].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim() || (m[0].match(/(?:alt|title|aria-label)="([^"]*)"/) || [])[1] || "").slice(0, 40); if (!outs.has(o)) outs.set(o, txt); found.set(o, h); }
    console.log(`${h}\t${s}\t${host(u)}\t${[...outs].map(([o, x]) => o + (x ? ` (${x})` : "")).join("; ").slice(0, 900)}`);
  } catch (e) { console.log(`${h}\tno answer\t${(e.cause && e.cause.code) || e.name}`); }
}));
const GUESS = ["hyundaimotors.co.il", "hyundai.co.il", "mercedes-benz.co.il", "audi.co.il", "cupraofficial.co.il", "cupra.co.il", "skoda.co.il", "seat.co.il", "volkswagen.co.il", "renault.co.il", "dacia.co.il", "nissan.co.il", "chery.co.il", "omoda.co.il", "jaecoo.co.il", "omodajaecoo.co.il", "ora.co.il", "gwm.co.il", "xpeng.co.il", "volvocars.co.il", "honda.co.il", "jeep.co.il", "fiat.co.il", "dsautomobiles.co.il", "ds-automobiles.co.il", "landrover.co.il", "jaguar.co.il", "ferrari.co.il", "baic.co.il", "dongfeng.co.il", "lepas.co.il", "kaiyi.co.il", "genesis.co.il", "smart.co.il", "leapmotor.co.il", "avatr.co.il", "polestar.co.il", "lynkco.co.il", "cadillac.co.il", "subaru.co.il", "kia-israel.co.il", "geely.co.il", "bydauto.co.il", "denza.co.il", "toyota.co.il", "lexus.co.il", "mg-israel.co.il", "changan.co.il", "suzuki.co.il", "kgm.co.il", "bmw.co.il", "mini.co.il", "porsche.co.il", "ford.co.il", "chevrolet.co.il", "opel.co.il", "peugeot.co.il", "citroen.co.il"];
console.log("\n== hosts: status, title, sitemap");
const hosts = [...new Set([...GUESS, ...found.keys()])];
const one = async o => {
  let line = o;
  for (const b of [`https://www.${o}/`, `https://${o}/`]) { try { const {s, u, t} = await get(b, 20000); line = `${o}\t${s}\t${u.slice(0, 80)}\t${((t.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || "").replace(/\s+/g, " ").trim().slice(0, 80)}`; if (s < 400) { try { const m = await get(new URL("/sitemap.xml", u).href, 20000); line += `\tsitemap ${m.s} ${(m.t.match(/<loc>/g) || []).length}`; } catch { line += "\tsitemap -"; } break; } } catch (e) { line = `${o}\tno answer (${(e.cause && e.cause.code) || e.name})`; } }
  return line;
};
for (let i = 0; i < hosts.length; i += 15) for (const l of await Promise.all(hosts.slice(i, i + 15).map(one))) console.log(l);
