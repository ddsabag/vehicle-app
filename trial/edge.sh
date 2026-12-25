#!/usr/bin/env bash
# Reads the zone's live settings with curl and jq only: no code of the repository that writes or checks them is used here. Reads only.
set -euo pipefail
T=$(printf '%s' "$CLOUDFLARE_API_TOKEN" | grep -oE 'Bearer [A-Za-z0-9_-]{30,}' | head -1 | cut -d' ' -f2 || true)
[ -n "$T" ] || T=$(printf '%s' "$CLOUDFLARE_API_TOKEN" | tr -d '[:space:]"')
echo "::add-mask::$T"
api() { curl -sS --max-time 30 -H "Authorization: Bearer $T" "https://api.cloudflare.com/client/v4$1"; }
Z=$(api "/zones?name=luchit.app" | jq -r '.result[0].id'); echo "::add-mask::$Z"
api "/zones/$Z/workers/routes" > "$RUNNER_TEMP/routes.json"
echo "--- routes that are live now"
jq -r '.result[] | [.pattern, (.script // "no Worker"), (if .script then "stays open when the free requests end: " + (.request_limit_fail_open|tostring) else "" end)] | @tsv' "$RUNNER_TEMP/routes.json" | sort
echo "--- against .github/edge.json of main"
jq -r '.result[] | select(.script == null) | .pattern' "$RUNNER_TEMP/routes.json" | sort > "$RUNNER_TEMP/live.txt"
jq -r '.noWorker[]' .github/edge.json | sort > "$RUNNER_TEMP/want.txt"
echo "lines without a Worker: live $(wc -l < "$RUNNER_TEMP/live.txt"), file $(wc -l < "$RUNNER_TEMP/want.txt")"
diff "$RUNNER_TEMP/live.txt" "$RUNNER_TEMP/want.txt" && echo "the same lines"
echo "routes of luchit-og: $(jq '[.result[] | select(.script == "luchit-og")] | length' "$RUNNER_TEMP/routes.json"), of them open: $(jq '[.result[] | select(.script == "luchit-og" and .request_limit_fail_open == true)] | length' "$RUNNER_TEMP/routes.json")"
for s in ssl ssl_automatic_mode always_use_https min_tls_version; do api "/zones/$Z/settings/$s" | jq -r --arg s "$s" '[$s, (.result.value|tostring), "changed " + (.result.modified_on // "never" | tostring)] | @tsv'; done
echo "--- when each Worker was last put on the site"
for w in luchit-og luchit-api luchit-live luchit-uptime luchit-mail luchit-reviews; do
  api "/accounts/$CF_ACCOUNT_ID/workers/scripts/$w/deployments" | jq -r --arg w "$w" '.result.deployments[:3][] | [$w, .created_on, .source, (.versions | map(.version_id[0:8] + " " + (.percentage|tostring) + "%") | join(","))] | @tsv'
done
