// 24.12.2026 one-off, READ ONLY: does GitHub accept the backup clock's key right now, and what does the clock say of itself. No key and no text of an answer is printed.
const t = String(process.env.GH_DISPATCH_TOKEN || "").trim(), H = { authorization: "Bearer " + t, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28", "user-agent": "luchit-uptime/1.0" };
for (const p of ["/rate_limit", "/repos/ddsabag/vehicle-app/actions/workflows/live-watch.yml/runs?branch=main&per_page=1", "/repos/ddsabag/vehicle-app/actions/workflows/social-publish.yml/runs?branch=main&per_page=30"]) {
  const r = await fetch("https://api.github.com" + p, { headers: H, signal: AbortSignal.timeout(15000) }), j = await r.json().catch(() => ({}));
  const say = String(j.message || "").replace(/\d{4,}/g, "#").slice(0, 160);
  console.log(p.split("?")[0], r.status, "limit", r.headers.get("x-ratelimit-limit"), "remaining", r.headers.get("x-ratelimit-remaining"), "reset", new Date(1000 * (r.headers.get("x-ratelimit-reset") || 0)).toISOString().slice(11, 16), "retry-after", r.headers.get("retry-after"), "·", say);
}
const h = await fetch("https://luchit-uptime.ddsabag.workers.dev/health", { signal: AbortSignal.timeout(15000) }).then(async r => ({ s: r.status, j: await r.json().catch(() => ({})) })).catch(e => ({ s: String(e) }));
console.log("health", h.s, JSON.stringify(h.j?.clock || null), "tick", h.j?.tick);
const st = await fetch("https://www.githubstatus.com/api/v2/incidents.json", { signal: AbortSignal.timeout(15000) }).then(r => r.json()).catch(e => ({ incidents: [], e: String(e) }));
for (const i of (st.incidents || []).slice(0, 4)) console.log("status", i.created_at, i.resolved_at, i.impact, "·", i.name.slice(0, 120));
