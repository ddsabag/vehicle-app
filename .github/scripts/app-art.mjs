// The app's drawn cars and its line icons, for the pages the generators write (models, brands, checks). A car is drawn as in the app: from its file in cars/,
// by the code between index.html's car-art marks (it runs by itself). The icons are index.html's <symbol id="i-..."> list.
import fs from "node:fs";
const src = fs.readFileSync("index.html", "utf8");
const part = (src.match(/\/\* car-art\b[^*]*\*\/([\s\S]*?)\/\* \/car-art \*\//) || [])[1];
if (!part) throw new Error("app-art: the car-art marks were not found in index.html");
const modelArt = new Function(part + "\nreturn modelArt;")(), CARS = JSON.parse(fs.readFileSync("cars/index.json", "utf8")).cars;
// the drawing of a model as most of its cars of one year look, by the app's own list (cars/index.json); "" while that generation is not drawn, never one of
// something like it. make: the maker as the register writes it, is(name): whether a model's name there is this one. It takes the text colour of its place
export const carArt = (make, is, year) => {
  const c = CARS.find(([, mk, md, , , y0, y1]) => mk === make && is(md) && y0 && year >= y0 && year <= (y1 || 9999));
  return c ? modelArt(JSON.parse(fs.readFileSync(`cars/${c[0]}.json`, "utf8")), 0, 0) : "";
};
// one of the app's icons, by its name there ("alert", "cal")
export const appIcon = id => {
  const m = src.match(new RegExp(`<symbol id="i-${id}" viewBox="([^"]+)">([\\s\\S]*?)</symbol>`));
  if (!m) throw new Error(`app-art: no icon i-${id} in index.html`);
  return `<svg class="i" viewBox="${m[1]}" aria-hidden="true">${m[2]}</svg>`;
};
// the icon of a check's page (check/<key>/) on its tile
const TOPIC = {recall: "alert", test: "cal", owners: "users", "license-fee": "doc", value: "tag", settlements: "scale", "off-road": "tow", plate: "id", "": "search"};
export const iconTile = id => `<span class="tic">${appIcon(id)}</span>`;
export const topicTile = key => TOPIC[key] ? iconTile(TOPIC[key]) : "";
