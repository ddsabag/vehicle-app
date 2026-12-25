#!/usr/bin/env bash
# Which way Cloudflare reaches GitHub, seen from outside: GitHub answers plain http with a redirect to https, so a Cloudflare that spoke http
# to it would send every visitor in a circle. One address, no scan.
set -uo pipefail
echo "GitHub itself, plain http: $(curl -s -o /dev/null -w '%{http_code} -> %{redirect_url}' --max-time 20 --resolve luchit.app:80:185.199.108.153 http://luchit.app/robots.txt)"
echo "GitHub itself, https:      $(curl -s -o /dev/null -w '%{http_code}, certificate check %{ssl_verify_result}' --max-time 20 --resolve luchit.app:443:185.199.108.153 https://luchit.app/robots.txt)"
echo "through Cloudflare, https, an address nobody kept: $(curl -s -o /dev/null -D - --max-time 20 "https://luchit.app/robots.txt?probe=$RANDOM$RANDOM" | tr -d '\r' | grep -iE '^(HTTP|cf-cache-status|location|server|age)' | tr '\n' ' ')"
echo "certificate of GitHub for luchit.app: $(echo | openssl s_client -servername luchit.app -connect 185.199.108.153:443 2>/dev/null | openssl x509 -noout -enddate -issuer 2>/dev/null | tr '\n' ' ')"
echo "certificate a visitor sees: $(echo | openssl s_client -servername luchit.app -connect luchit.app:443 2>/dev/null | openssl x509 -noout -enddate -issuer 2>/dev/null | tr '\n' ' ')"
