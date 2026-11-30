#!/bin/bash
set -euo pipefail
umask 077
export PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/bin
# Reviewed upgrade candidate only. No runtime, service or database operation.
# Preserve every historical rollback; use an exact previous-source identity.
fail(){ echo "Policy upgrade held: $1" >&2; exit 65; }
if [[ $# != 5 || ( "$1" != activate && "$1" != intake ) || "$2" != /* ||
      ! "$3" =~ ^[a-f0-9]{40}$ || "$4" != "$3" ||
      ( "$5" != --check && "$5" != --upgrade ) ]]; then
  echo 'usage: upgrade-root-signed-policy.sh <activate|intake> <root-owned-main-checkout> <exact-main-sha> <approve-same-sha> <--check|--upgrade>' >&2
  exit 64
fi
kind="$1"; checkout="$2"; sha="$3"; action="$5"
(( EUID == 0 )) || fail 'root-only operator'
ROOT=/usr/local/libexec/lightworld-deploy
CURRENT="$ROOT/tradeos-signed-$kind"
ENTRY="/usr/local/sbin/lightworld-tradeos-signed-$kind"
LOCK_DIR=/var/lock/lightworld-deploy
APP_LOCK="$LOCK_DIR/tradeos-africa.staging.lock"
GLOBAL_LOCK="$LOCK_DIR/heavy-deploy.lock"
installer="$checkout/ops/release/install-root-signed-$kind.sh"
trusted(){
  local p="$1" mode
  [[ ! -L "$p" && "$(stat -c '%u' -- "$p")" == 0 ]] || fail 'untrusted path'
  if [[ "$2" == dir ]]; then [[ -d "$p" ]] || fail 'expected directory'
  else [[ -f "$p" && "$(stat -c '%h' -- "$p")" == 1 ]] || fail 'expected single-link regular file'; fi
  mode="$(stat -c '%a' -- "$p")"
  (( (8#$mode & 0022) == 0 )) || fail 'writable privileged path'
}
chain(){
  local p="$1"
  [[ "$(realpath -e -- "$p")" == "$p" ]] || fail 'noncanonical path'
  while :; do trusted "$p" dir; [[ "$p" == / ]] && break; p="$(dirname -- "$p")"; done
}
main_identity(){
  [[ "$(gh api repos/christianagbotah/tradeos-africa/branches/main --jq .commit.sha)" == "$sha" ]] || fail 'not exact current main'
}
chain "$checkout"; chain "$checkout/ops/release"; chain "$checkout/.git"; chain "$ROOT"; chain /usr/local/sbin
canonical_lock="$(realpath -e -- "$LOCK_DIR")"
if [[ "$canonical_lock" != "$LOCK_DIR" ]]; then
  chain /var
  [[ -L /var/lock && "$(stat -c '%u' -- /var/lock)" == 0 &&
    "$(realpath -e -- /var/lock)" == /run/lock &&
    "$canonical_lock" == /run/lock/lightworld-deploy && ! -L "$LOCK_DIR" ]] || fail 'unsafe lock alias'
fi
chain "$canonical_lock"
[[ "$(git -C "$checkout" rev-parse HEAD)" == "$sha" &&
   "$(git -C "$checkout" rev-parse --show-toplevel)" == "$checkout" &&
   -z "$(git -C "$checkout" status --porcelain --untracked-files=all)" ]] || fail 'wrong or dirty checkout'
main_identity
oldfiles=(verify-attested-runtime-release.sh inspect-ci-artifact-pilot.py rehearse-ci-artifact-pilot.py rehearse-signed-runtime-release.py check-promotion-migrations.mjs check-promotion-finance.mjs check-signed-release-readiness.mjs check-root-backup-evidence.py)
if [[ "$kind" == activate ]]; then
  oldfiles+=(signed-release-activate.sh activate-signed-runtime.mjs controlled-cutover.mjs release-retention-plan.mjs verify-runtime-tree.mjs)
else oldfiles+=(signed-release-intake.sh); fi
newfiles=("${oldfiles[@]}" proposed-expansion-0070.mjs proposed-expansion-0081.mjs)
verify_toolset(){
  local dir="$1" entry="$2"; shift 2
  local name count
  local -a names=("$@")
  trusted "$dir" dir; trusted "$entry" file
  [[ "$(stat -c '%a' -- "$dir")" == 755 ]] || fail 'unexpected tool directory mode'
  count="$(find "$dir" -mindepth 1 -maxdepth 1 -printf x | wc -c)"
  [[ "$count" == "$((${#names[@]}+3))" ]] || fail 'unexpected installed inventory'
  for name in "${names[@]}" installer-source-commit entrypoint-sha256 SHA256SUMS; do trusted "$dir/$name" file; done
  diff -u <(printf '%s\n' "${names[@]}" installer-source-commit entrypoint-sha256 | sort) \
    <(awk 'NF!=2 || length($1)!=64 || $1~/[^a-f0-9]/ {exit 65} {print $2}' "$dir/SHA256SUMS" | sort) >/dev/null || fail 'unexpected checksum paths'
  (cd "$dir" && sha256sum -c --strict --status SHA256SUMS) || fail 'toolset checksum mismatch'
  [[ "$(cat "$dir/entrypoint-sha256")" == "$(sha256sum "$entry" | cut -d' ' -f1)" ]] || fail 'entrypoint checksum mismatch'
}
verify_toolset "$CURRENT" "$ENTRY" "${oldfiles[@]}"
old="$(cat "$CURRENT/installer-source-commit")"
[[ "$old" =~ ^[a-f0-9]{40}$ && "$old" != "$sha" ]] || fail 'invalid previous source'
git -C "$checkout" merge-base --is-ancestor "$old" "$sha" || fail 'previous source not ancestor'
BACKUP="$ROOT/tradeos-signed-$kind-policy-rollback-$old"
ENTRY_BACKUP="/usr/local/sbin/.lightworld-tradeos-signed-$kind-policy-rollback-$old"
FAILED="$ROOT/.tradeos-signed-$kind-policy-failed-$sha"
ENTRY_FAILED="/usr/local/sbin/.lightworld-tradeos-signed-$kind-policy-failed-$sha"
check(){
  local name
  main_identity
  verify_toolset "$CURRENT" "$ENTRY" "${oldfiles[@]}"
  [[ "$(cat "$CURRENT/installer-source-commit")" == "$old" ]] || fail 'installed source changed'
  for name in "${oldfiles[@]}"; do
    git -C "$checkout" show "$old:ops/release/$name" | cmp -s - "$CURRENT/$name" || fail 'installed tool differs from recorded source'
  done
  git -C "$checkout" show "$old:ops/release/root-signed-$kind-entrypoint.sh" | cmp -s - "$ENTRY" || fail 'installed launcher differs from recorded source'
  for name in "${newfiles[@]}" "root-signed-$kind-entrypoint.sh" "install-root-signed-$kind.sh"; do
    trusted "$checkout/ops/release/$name" file
    git -C "$checkout" show "$sha:ops/release/$name" | cmp -s - "$checkout/ops/release/$name" || fail 'candidate bytes differ from exact source'
  done
  # No deletion or overwrite of older rollback versions, even if obsolete.
  for name in "$BACKUP" "$ENTRY_BACKUP" "$FAILED" "$ENTRY_FAILED"; do [[ ! -e "$name" && ! -L "$name" ]] || fail 'this upgrade already has rollback or failure evidence'; done
  for name in "$ROOT"/.tradeos-signed-"$kind"-policy-failed-* /usr/local/sbin/.lightworld-tradeos-signed-"$kind"-policy-failed-*; do
    [[ ! -e "$name" && ! -L "$name" ]] || fail 'unresolved previous policy upgrade'
  done
  /bin/bash "$installer" "$checkout" "$sha" --check
}
check
if [[ "$action" == --check ]]; then echo "policy_upgrade_preflight=true tool=$kind source_sha=$sha no_files_changed=true"; exit 0; fi
for lock in "$GLOBAL_LOCK" "$APP_LOCK"; do [[ ! -L "$lock" ]] || fail 'unsafe lock'; if [[ -e "$lock" ]]; then trusted "$lock" file; fi; done
exec {global_fd}>"$GLOBAL_LOCK"; flock -n "$global_fd" || exit 75
exec {app_fd}>"$APP_LOCK"; flock -n "$app_fd" || exit 75
check
moved_dir=0; moved_entry=0; complete=0
restore_old(){
  local status=$?
  trap - EXIT
  if (( !complete && (moved_dir || moved_entry) )); then
    set +e
    if (( moved_dir )) && [[ -e "$CURRENT" && ! -L "$CURRENT" && ! -e "$FAILED" && ! -L "$FAILED" ]]; then mv -T -- "$CURRENT" "$FAILED" || status=65; fi
    if (( moved_entry )) && [[ -e "$ENTRY" && ! -L "$ENTRY" && ! -e "$ENTRY_FAILED" && ! -L "$ENTRY_FAILED" ]]; then mv -T -- "$ENTRY" "$ENTRY_FAILED" || status=65; fi
    if (( moved_dir )) && [[ -d "$BACKUP" && ! -e "$CURRENT" && ! -L "$CURRENT" ]]; then mv -T -- "$BACKUP" "$CURRENT" || status=65; fi
    if (( moved_entry )) && [[ -f "$ENTRY_BACKUP" && ! -e "$ENTRY" && ! -L "$ENTRY" ]]; then mv -T -- "$ENTRY_BACKUP" "$ENTRY" || status=65; fi
    (verify_toolset "$CURRENT" "$ENTRY" "${oldfiles[@]}") || status=65
    echo 'Policy upgrade interrupted; retain recovery evidence for operator review' >&2
  fi
  exit "$status"
}
trap restore_old EXIT
mv -T -- "$CURRENT" "$BACKUP"; moved_dir=1
mv -T -- "$ENTRY" "$ENTRY_BACKUP"; moved_entry=1
/bin/bash "$installer" "$checkout" "$sha" --install
verify_toolset "$CURRENT" "$ENTRY" "${newfiles[@]}"
[[ "$(cat "$CURRENT/installer-source-commit")" == "$sha" ]] || fail 'incorrect installed source'
verify_toolset "$BACKUP" "$ENTRY_BACKUP" "${oldfiles[@]}"
complete=1
echo "policy_upgrade_verified=true tool=$kind source_sha=$sha old_tools_preserved=true no_activation=true"
