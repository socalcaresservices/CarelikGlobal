#!/usr/bin/env bash
# Fake curl for the authentication-separation script tests. For https://<api>.execute-api... it answers /v1/me from a rule table keyed by the token marker found in the -K header
# file; for anything else (file:// URLs) it runs the real curl. Tokens are never written anywhere by this mock.
args=("$@"); url="${args[-1]}"
if [[ "$url" == https://*execute-api* ]]; then
  tok=""; for ((i=0;i<${#args[@]};i++)); do [[ "${args[$i]}" == -K ]] && tok=$(sed -n 's/.*Bearer \(.*\)".*/\1/p' "${args[$((i+1))]}"); done
  host=$(sed -E 's#https://([a-z0-9]+)\..*#\1#' <<<"$url"); path=$(sed -E 's#https://[^/]+(/[^?]*).*#\1#' <<<"$url")
  # a rule is a status code, or {"code": n, "body": {...}}; "<token>@<path>" takes precedence over "<token>" and "*"
  rule=$(jq -c --arg h "$host" --arg t "${tok:-none}" --arg p "$path" '.[$h][$t + "@" + $p] // .[$h][$t] // .[$h]["*"] // 401' "$MOCK_DIR/state/api-rules.json")
  code=$(jq -r 'if type == "object" then .code else . end' <<<"$rule"); body=$(jq -c 'if type == "object" then (.body // {}) else empty end' <<<"$rule")
  fmt=""; for ((i=0;i<${#args[@]};i++)); do [[ "${args[$i]}" == -w ]] && fmt="${args[$((i+1))]}"; done
  [[ -n "$body" && "$fmt" == $'\n'* || -n "$body" && "$fmt" == '\n'* ]] && printf '%s' "$body"
  [[ -n "$fmt" ]] && printf '%b' "${fmt//%\{http_code\}/$code}"
  exit 0
fi
# response headers of the served site (-D -): the Content-Security-Policy the test wants the "CDN" to serve; none when MOCK_CSP is empty
for a in "${args[@]}"; do
  if [[ "$a" == -D ]]; then [[ -n "${MOCK_CSP:-}" ]] && printf 'HTTP/2 200\r\ncontent-security-policy: %s\r\n\r\n' "$MOCK_CSP"; exit 0; fi
done
exec "$REAL_CURL" "$@"
