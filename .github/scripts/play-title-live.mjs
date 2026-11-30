// Reads the PUBLIC Play store page and says which title it shows (old or new); prints no numbers
const r = await fetch("https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&hl=he&gl=IL", {headers: {"accept-language": "he"}});
const h = await r.text();
const t = (h.match(/<title>([^<]*)<\/title>/) || [])[1] || "";
console.log("status", r.status);
console.log("new title live:", t.includes("לפי מספר רכב"), "| old title live:", t.includes("ומספר רישוי"));
console.log("page title:", t.replace(/\d/g, "#"));
