// Reads the PUBLIC Play store page and says which title it shows (old or new); prints no numbers
const r = await fetch("https://play.google.com/store/apps/details?id=com.ddsabag.pratirechev&hl=iw", {headers: {"accept-language": "he-IL,he"}});
const h = await r.text();
console.log("status", r.status, "len-class", h.length > 100000 ? "big" : "small");
console.log("new title in page:", h.includes("בדיקת רכב לפי מספר רכב"), "| old title in page:", h.includes("בדיקת רכב ומספר רישוי"));
const og = (h.match(/property="og:title" content="([^"]*)"/) || [])[1] || (h.match(/<title[^>]*>([^<]*)</) || [])[1] || "none";
console.log("og/title:", og.replace(/\d/g, "#"));
