#!/usr/bin/env bash
# Rollback-reference storage management for CloudShell (home is about 1 GB and fills up).
# Compressed archives of ~/ogevia-rollback-refs/<folder> live in ONE dedicated, private, versioned, encrypted S3 bucket.
# Modes:
#   status                 read-only: disk use, each local rollback folder, and whether a verified archive exists in S3
#   setup                  creates the bucket (needs OGEVIA_DEPLOY_APPROVAL; you TYPE  CREATE-ROLLBACK-ARCHIVE). Idempotent.
#   archive <folder>       streams tar.gz to S3 (no local temp space), writes a sha256 + file-count manifest, then re-reads it from S3 and compares
#   archive-all            archive every local folder that has no verified archive yet
#   reclaim <folder>       the ONLY mode that deletes anything: re-verifies the S3 archive now, then you TYPE  RECLAIM-<folder>; the local folder is then removed
# Nothing else in this tool ever deletes a file. archive/archive-all/status never touch the local folders.
set -euo pipefail
set +x +H
umask 077
export AWS_REGION=us-west-2 AWS_DEFAULT_REGION=us-west-2 AWS_PAGER=""
stop() { echo "STOP: $*" >&2; exit 2; }
ACCOUNT=300094796789
BUCKET="${OGEVIA_ROLLBACK_BUCKET:-ogevia-rollback-archive-$ACCOUNT-us-west-2}"
REFS="${OGEVIA_ROLLBACK_REFS:-$HOME/ogevia-rollback-refs}"
PREFIX="refs"
MODE="${1:-status}"; ARG="${2:-}"
[[ "$(aws sts get-caller-identity --query Account --output text)" == "$ACCOUNT" ]] || stop "wrong AWS account (expected $ACCOUNT)"
confirm() { local want="$1"; shift; echo "$*"; read -r -p "Type $want to continue: " ans; [[ "$ans" == "$want" ]] || stop "confirmation not typed; nothing changed"; }
folder_ok() { [[ -n "$1" && "$1" != */* && "$1" != .* && -d "$REFS/$1" ]] || stop "'$1' is not a folder directly inside $REFS"; }
manifest_of() { local f="$1"; echo "files=$(find "$REFS/$f" -type f | wc -l) bytes=$(find "$REFS/$f" -type f -printf '%s\n' | awk '{s+=$1} END{print s+0}')"; }
# stream the archive back from S3 and print its sha256 and file count; no local space needed
s3_facts() { local f="$1" sha n
  sha="$(aws s3 cp "s3://$BUCKET/$PREFIX/$f.tar.gz" - | sha256sum | cut -d' ' -f1)"
  n="$(aws s3 cp "s3://$BUCKET/$PREFIX/$f.tar.gz" - | tar tzf - | grep -vc '/$' || true)"
  echo "$sha $n"; }
recorded() { aws s3 cp "s3://$BUCKET/$PREFIX/$1.manifest" - 2>/dev/null || true; }
verified() { # 0 only if the archive re-read from S3 matches the manifest written at upload
  local f="$1" m want_sha want_n got; m="$(recorded "$f")"; [[ -n "$m" ]] || return 1
  want_sha="$(sed -n 's/^sha256=//p' <<<"$m")"; want_n="$(sed -n 's/^files=//p' <<<"$m")"
  got="$(s3_facts "$f")"; [[ "$got" == "$want_sha $want_n" ]]; }
case "$MODE" in
status)
  echo "== disk"; df -h "$HOME" /tmp | cat
  echo "== local rollback folders (size, archive state)"
  [[ -d "$REFS" ]] || { echo "none ($REFS does not exist)"; exit 0; }
  for d in "$REFS"/*/; do f="$(basename "$d")"; sz="$(du -sh "$d" 2>/dev/null | cut -f1)"
    if aws s3api head-object --bucket "$BUCKET" --key "$PREFIX/$f.manifest" >/dev/null 2>&1; then st="archived (not re-verified here; run archive to re-check)"; else st="NOT archived"; fi
    printf '%-60s %8s  %s\n' "$f" "$sz" "$st"; done;;
setup)
  : "${OGEVIA_DEPLOY_APPROVAL:?set OGEVIA_DEPLOY_APPROVAL}"
  confirm CREATE-ROLLBACK-ARCHIVE "ABOUT TO CREATE (if absent) the private S3 bucket $BUCKET in account $ACCOUNT, us-west-2: public access blocked, versioning on, SSE-S3 encryption, TLS-only policy, current objects never expire (older versions expire after 365 days). Recurring cost: storage only."
  aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null || aws s3api create-bucket --bucket "$BUCKET" --region us-west-2 --create-bucket-configuration LocationConstraint=us-west-2 >/dev/null
  aws s3api put-public-access-block --bucket "$BUCKET" --public-access-block-configuration BlockPublicAcls=true,IgnorePublicAcls=true,BlockPublicPolicy=true,RestrictPublicBuckets=true
  aws s3api put-bucket-versioning --bucket "$BUCKET" --versioning-configuration Status=Enabled
  aws s3api put-bucket-encryption --bucket "$BUCKET" --server-side-encryption-configuration '{"Rules":[{"ApplyServerSideEncryptionByDefault":{"SSEAlgorithm":"AES256"}}]}'
  aws s3api put-bucket-policy --bucket "$BUCKET" --policy "{\"Version\":\"2012-10-17\",\"Statement\":[{\"Sid\":\"TlsOnly\",\"Effect\":\"Deny\",\"Principal\":\"*\",\"Action\":\"s3:*\",\"Resource\":[\"arn:aws:s3:::$BUCKET\",\"arn:aws:s3:::$BUCKET/*\"],\"Condition\":{\"Bool\":{\"aws:SecureTransport\":\"false\"}}}]}"
  aws s3api put-bucket-lifecycle-configuration --bucket "$BUCKET" --lifecycle-configuration '{"Rules":[{"ID":"cool-old-archives","Status":"Enabled","Filter":{"Prefix":"refs/"},"Transitions":[{"Days":30,"StorageClass":"STANDARD_IA"}],"NoncurrentVersionExpiration":{"NoncurrentDays":365},"AbortIncompleteMultipartUpload":{"DaysAfterInitiation":7}}]}'
  echo "READY: s3://$BUCKET (private, versioned, encrypted). Next: archive-all";;
archive|archive-all)
  aws s3api head-bucket --bucket "$BUCKET" 2>/dev/null || stop "bucket $BUCKET does not exist: run setup first (needs your approval)"
  if [[ "$MODE" == archive ]]; then LIST=("$ARG"); folder_ok "$ARG"; else LIST=(); for d in "$REFS"/*/; do LIST+=("$(basename "$d")"); done; fi
  for f in "${LIST[@]}"; do
    if verified "$f"; then echo "SKIP $f: archive already in S3 and re-verified"; continue; fi
    m="$(manifest_of "$f")"; want_n="${m#files=}"; want_n="${want_n%% *}"
    echo "ARCHIVE $f ($m) -> s3://$BUCKET/$PREFIX/$f.tar.gz"
    tar czf - -C "$REFS" "$f" | aws s3 cp - "s3://$BUCKET/$PREFIX/$f.tar.gz" --only-show-errors --expected-size 5368709120
    read -r sha n <<<"$(s3_facts "$f")"
    [[ "$n" == "$want_n" ]] || stop "archive of $f holds $n files but the folder has $want_n. The local folder is untouched."
    printf 'sha256=%s\nfiles=%s\nsource=%s\nuploaded=%s\n' "$sha" "$n" "$f" "$(date -u +%FT%TZ)" | aws s3 cp - "s3://$BUCKET/$PREFIX/$f.manifest" --only-show-errors
    verified "$f" || stop "re-verification of $f failed. The local folder is untouched."
    echo "VERIFIED $f: sha256=${sha:0:12}... files=$n. Local folder untouched."
  done;;
reclaim)
  folder_ok "$ARG"; verified "$ARG" || stop "no verified S3 archive for $ARG: run archive $ARG first. Nothing deleted."
  confirm "RECLAIM-$ARG" "ABOUT TO DELETE the local folder $REFS/$ARG. A verified, re-read copy is in s3://$BUCKET/$PREFIX/$ARG.tar.gz (restore: aws s3 cp that object - | tar xzf - -C $REFS)."
  rm -rf -- "${REFS:?}/$ARG"; echo "RECLAIMED $ARG (copy in S3)";;
*) stop "usage: status | setup | archive <folder> | archive-all | reclaim <folder>";;
esac
