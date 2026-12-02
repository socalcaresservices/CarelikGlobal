#!/usr/bin/env bash
# READ-ONLY. Describes every item in the CloudShell home folder (and in ogevia-rollback-refs) so a person can decide what is safe to delete. It deletes and writes NOTHING.
#   bash EVALUATE_CLOUDSHELL_HOME.sh [home-folder]        (default: $HOME)
# For each archive or folder it prints: size, age, whether its .sha256 file still matches (integrity), what is inside (first entries and file count), and whether the contents mention
# PRODUCTION names (Ogevia-prd-*, ogevia_prd). Anything that mentions production is marked REVIEW: never delete it on a guess.
set -uo pipefail
set +x +H
H="${1:-$HOME}"
[[ -d "$H" ]] || { echo "STOP: $H is not a folder" >&2; exit 2; }
PROD='Ogevia-prd-|ogevia_prd|prd-pkg|production release'
age() { local m; m="$(stat -c %Y "$1" 2>/dev/null || echo 0)"; echo $(( ( $(date +%s) - m ) / 86400 ))d; }
size() { du -sh "$1" 2>/dev/null | cut -f1; }
scan_tgz() { timeout 120 bash -c 'tar -xzOf "$1" 2>/dev/null | grep -a -c -E "$2"' _ "$1" "$PROD" 2>/dev/null || true; }
scan_dir() { timeout 120 bash -c 'grep -r -a -I -c -E "$2" "$1" 2>/dev/null | awk -F: "{s+=\$NF} END{print s+0}"' _ "$1" "$PROD" 2>/dev/null || true; }
verdict() { # $1 name, $2 production-mentions, $3 integrity
  if [[ "${2:-0}" -gt 0 ]]; then echo "REVIEW: mentions production; do not delete without the owner's say-so"
  elif [[ "$3" == "CORRUPT" ]]; then echo "CORRUPT (unreadable, or its checksum does not match): not a usable rollback copy"
  else echo "TEST-only content (no production names found)"; fi; }
echo "== disk"; df -h "$H" | tail -1
echo; echo "== archives (*.tgz) in $H and $H/ogevia-rollback-refs"
for f in "$H"/*.tgz "$H"/ogevia-rollback-refs/*.tgz; do
  [[ -f "$f" ]] || continue
  integ="no checksum file"; if [[ -f "$f.sha256" ]]; then if (cd "$(dirname "$f")" && sha256sum --check --status "$(basename "$f").sha256" 2>/dev/null); then integ="OK"; else integ="CORRUPT"; fi; fi
  n="$(tar -tzf "$f" 2>/dev/null | wc -l)"; top="$(tar -tzf "$f" 2>/dev/null | head -2 | tr '\n' ' ')"
  [[ "$n" -gt 0 ]] || integ="CORRUPT"
  p="$(scan_tgz "$f")"
  printf '%s\n  size %s  age %s  integrity %s  files %s  starts: %s\n  production mentions: %s  => %s\n' "$f" "$(size "$f")" "$(age "$f")" "$integ" "$n" "$top" "${p:-0}" "$(verdict "$f" "${p:-0}" "$integ")"
done
echo; echo "== folders in $H and $H/ogevia-rollback-refs"
for d in "$H"/*/ "$H"/ogevia-rollback-refs/*/; do
  [[ -d "$d" ]] || continue; d="${d%/}"; [[ "$(basename "$d")" == "ogevia-rollback-refs" ]] && continue
  n="$(find "$d" -type f 2>/dev/null | wc -l)"; top="$(ls "$d" 2>/dev/null | head -4 | tr '\n' ' ')"
  p="$(scan_dir "$d")"
  dup=""; b="$(basename "$d")"; if [[ "$(dirname "$d")" == "$H" && -d "$H/ogevia-rollback-refs/$b" ]]; then dup="  DUPLICATE: a saved copy exists in ogevia-rollback-refs/ ($(size "$H/ogevia-rollback-refs/$b"))"; fi
  printf '%s\n  size %s  age %s  files %s  starts: %s%s\n  production mentions: %s  => %s\n' "$d" "$(size "$d")" "$(age "$d")" "$n" "$top" "$dup" "${p:-0}" "$(verdict "$d" "${p:-0}" "OK")"
done
echo; echo "== done (nothing was changed)"
