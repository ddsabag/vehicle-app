// Looks through ONE importer's site for notices of class action settlements. Run from any page of that site:
//   window.SC = siteScan().then(showScan)      (it takes some minutes; then read the page's text)
// It reads every page that the site's own sitemaps and home page name, one after the other, and prints only the lines around the words that matter.
// The names of all the other PDF files are printed too: a notice can stand in a file with an ordinary name.
// Gentle on the site: one page at a time with a short pause, the service and customers' pages first; after 5 refusals in a row (403, 429, 5xx) it stops and says how many pages were left.
// 28.12.2026: a deal of BYD stood on a page called "customer-information", which a look at the names of pages passes over.
var siteScan = async function (o) {
  o = o || {};
  var host = location.host.replace(/^www\./, ''), MAX = o.max || 300, AT = o.at || 1, WAIT = o.wait == null ? 350 : o.wait, off = 0, halt = false;
  var FIRST = /service|owner|customer|client|legal|law|info|notice|warranty|recall|about|faq|terms|public|update|הודע|מידע|שירות|אחריות|לקוח|משפט|קריאת|ריקול|עדכונ|חשוב|תקנון|בעלי/i;
  var RX = /הסדרי? ה?פשרה|הסכם ה?פשרה|תובענ|ייצוגיות|תביעה ייצוגית|הסתלקות|ת["״']{1,2}צ|פסק[- ]דין/g, NM = /פשרה|תובענ|ייצוגי|הסתלקות|תצ-|פסק-דין|settle|compromise|class-action/i;
  var path = function (u) { try { var p = new URL(u, location.href); return p.host.replace(/^www\./, '') === host ? decodeURI(p.pathname) : null; } catch (e) { return null; } };
  var get = async function (u) { try { var c = new AbortController(), t = setTimeout(function () { c.abort(); }, 15000); var r = await fetch(u, { signal: c.signal }); var x = await r.text(); clearTimeout(t); return { s: r.status, t: x }; } catch (e) { return { s: 0, t: '' }; } };
  var maps = [], seen = {}, pages = new Map(), files = new Map(), q = ['/robots.txt', '/sitemap.xml', '/sitemap_index.xml', '/page-sitemap.xml', '/wp-sitemap.xml'];
  while (q.length) {
    var u = q.shift(); if (seen[u]) continue; seen[u] = 1;
    var a = await get(u);
    if (u === '/robots.txt') { (a.t.match(/sitemap:\s*\S+/gi) || []).forEach(function (m) { var p = path(m.replace(/^sitemap:\s*/i, '')); if (p) q.push(p); }); continue; }
    var locs = Array.from(a.t.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+)/g)).map(function (m) { return m[1].trim(); });
    if (locs.length) maps.push(u + ' ' + locs.length);
    var mods = Array.from(a.t.matchAll(/<(?:url|sitemap)>([\s\S]*?)<\/(?:url|sitemap)>/g)).map(function (m) { return (/<lastmod>([^<]{10})/.exec(m[1]) || [])[1] || ''; });
    locs.forEach(function (l, i) { var p = path(l); if (!p) return; if (/\.xml/.test(l)) q.push(p); else pages.set(p, mods[i] || ''); });
  }
  var links = function (d, from) { Array.from(d.querySelectorAll('a[href]')).forEach(function (x) { var h = x.getAttribute('href'), p = path(h), t = x.textContent.replace(/\s+/g, ' ').trim(); if (/\.pdf/i.test(h) || NM.test(t) || NM.test(decodeURIComponent(h.replace(/%(?![0-9A-F]{2})/gi, '%25')))) files.set(decodeURIComponent(h.replace(/%(?![0-9A-F]{2})/gi, '%25')).replace(/^https?:\/\/[^\/]*/, function (m) { return m.replace(/^https?:\/\/(www\.)?/, '') === host ? '' : m; }) + ' | ' + t.slice(0, 90), from); if (p && !/\.(pdf|jpe?g|png|webp|svg|docx?|xlsx?|zip|mp4)$/i.test(p) && from === '/' && !pages.has(p)) pages.set(p, 'link'); }); };
  links(document, '/');
  var hits = [], bad = [], thin = 0, read = 0, all = Array.from(pages.keys()), list = all.filter(function (p) { return FIRST.test(p); }).concat(all.filter(function (p) { return !FIRST.test(p); })).slice(0, MAX), k = 0;
  var one = async function () {
    while (k < list.length && !halt) {
      if (WAIT) await new Promise(function (r) { setTimeout(r, WAIT); });
      var p = list[k++], a = await get(encodeURI(p)); if (a.s !== 200) { bad.push(p + ' ' + a.s); if (a.s === 403 || a.s === 429 || a.s >= 500) { if (++off >= 5) halt = true; else await new Promise(function (r) { setTimeout(r, 4000); }); } continue; }
      off = 0;
      var d = new DOMParser().parseFromString(a.t, 'text/html'); links(d, p);
      d.querySelectorAll('script,style,noscript,svg').forEach(function (x) { x.remove(); });
      var t = (d.body ? d.body.textContent : '').replace(/\s+/g, ' '); read++; if (t.length < 400) thin++;
      var m = Array.from(t.matchAll(RX)); if (m.length) hits.push({ p: p, m: pages.get(p), n: m.length, at: t.slice(Math.max(0, m[0].index - 120), m[0].index + 260) + (m.length > 1 && m[m.length - 1].index - m[0].index > 400 ? ' ... ' + t.slice(m[m.length - 1].index - 80, m[m.length - 1].index + 160) : '') });
    }
  };
  await Promise.all(Array.from({ length: AT }, one));
  var foot = {}; hits.forEach(function (h) { foot[h.at] = (foot[h.at] || 0) + 1; });
  var same = hits.filter(function (h) { return foot[h.at] > 3; }), own = hits.filter(function (h) { return foot[h.at] <= 3; });
  return [location.host, 'maps ' + maps.join(', '), 'pages ' + pages.size + ', read ' + read + ' of ' + list.length + (halt ? ' (STOPPED: the site refused ' + off + ' in a row)' : '') + ', thin ' + thin + ', not 200: ' + bad.length + (bad.length ? ' (' + bad.slice(0, 6).join('; ') + ')' : ''),
    'the same line on many pages: ' + same.length + (same.length ? ' | ' + same[0].at : ''), 'HITS ' + own.length].concat(own.map(function (h) { return '- ' + h.p + ' (' + h.m + ', ' + h.n + '): ' + h.at; }), ['FILES AND LINKS with the words:'],
    Array.from(files).filter(function (f) { return NM.test(f[0]); }).map(function (f) { return '* ' + f[0] + ' (on ' + f[1] + ')'; }), ['OTHER PDF:'], Array.from(files).filter(function (f) { return !NM.test(f[0]); }).map(function (f) { return '. ' + f[0].slice(-110) + ' (on ' + f[1].slice(0, 40) + ')'; })).join('\n');
};
var showScan = function (t) { document.body.innerHTML = '<main><pre></pre></main>'; document.querySelector('pre').textContent = 'SCAN DONE\n' + String(t).replace(/\d{9}/g, '<id>').slice(0, 24000); return t.length; };
