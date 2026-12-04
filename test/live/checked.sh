# Sourced by real-use.sh. verify_project runs the project's verify_without_kogen so that its first
# failing command fails the check: a function called after `||` or in `if` would run with `set -e`
# switched off, and its last command alone would decide (call verify_project as a plain command).
verify_project() {
  set +e
  ( set -e; verify_without_kogen ) >> "$log" 2>&1
  status=$?
  set -e
  [ "$status" -eq 0 ] || fail "the project's own checks fail on the new commit (status $status)"
}

# Keep output visible for browser login, but use the command's status, not tee's status.
run_logged() {
  rm -f "$run_dir/command.status"
  (
    set +e
    "$@" 2>&1
    printf '%s\n' "$?" > "$run_dir/command.status"
  ) | tee -a "$log"
  status=$(cat "$run_dir/command.status")
  [ "$status" -eq 0 ] || fail "$* failed (status $status)"
}

# The engine writes start before the baseline checks and before it prints "building".
wait_for_build_start() (
  pid=$1 runs=$2 slug=$3 previous=$4 max_wait=$5
  deadline=$(( $(date +%s) + max_wait ))
  while kill -0 "$pid" 2>/dev/null; do
    for output in "$runs"/*/log.jsonl; do
      if [ -f "$output" ] && ! grep -Fxq "$output" "$previous" &&
         grep -F '"event":"start"' "$output" | grep -Fq "\"slug\":\"$slug\""; then
        exit 0
      fi
    done
    [ "$(date +%s)" -lt "$deadline" ] || exit 1
    sleep 1
  done
  exit 1
)

run_live_init() {
  if [ "$1" = kogen ]; then
    # Kogen's own Cucumber hooks need an archive even for the runner probe.
    KOGEN_ARCHIVE="$run_dir/kogen.tar.gz" run_logged kogen init
  else
    run_logged kogen init
  fi
}

# ChatGPT readiness from `kogen provider list`: the ordinary interactive login, or a fresh managed
# access snapshot the release runner wrote through KOGEN_LIVE_CREDENTIALS.
chatgpt_managed() {
  printf '%s\n' "$1" | grep -q '^chatgpt: managed access snapshot fresh ('
}

chatgpt_ready() {
  printf '%s\n' "$1" | grep -q '^chatgpt: signed in' || chatgpt_managed "$1"
}

# A managed snapshot line, whatever its state, keeps the chatgpt route: a refused snapshot is never
# rescued by a saved Claude Code token.
live_route() {
  if printf '%s\n' "$1" | grep -q '^claude-code: token saved (not verified)$' &&
    ! printf '%s\n' "$1" | grep -q '^chatgpt: signed in' &&
    ! printf '%s\n' "$1" | grep -q '^chatgpt: managed access snapshot'; then
    printf 'claude-code\n'
  else
    printf 'chatgpt\n'
  fi
}

# The run home's managed snapshot is its own regular access-only file: never a symbolic link to the
# refresh owner's state and never refresh-bearing.
managed_snapshot_isolated() {
  snapshot="$HOME/.kogen/credentials/chatgpt.json"
  [ -f "$snapshot" ] && [ ! -L "$snapshot" ] &&
    python3 -c 'import json, sys; c = json.load(open(sys.argv[1])); sys.exit(not isinstance(c, dict) or "refresh_token" in c)' "$snapshot"
}

# The card and reviewed files can quote the behaviour under test. They are
# retained as evidence and are still covered by the credential scan.
claude_route_outputs_clean() (
  matches=$(find "$run_dir" -maxdepth 1 -type f \
    ! -name request.md ! -name card.out ! -name reviewed-approval.txt ! -name reviewed-result.txt \
    -exec sh -c 'grep -IlF "provider login chatgpt" "$@"; [ "$?" -le 1 ]' sh {} +) || exit 1
  [ -z "$matches" ]
)

# no_ai_attribution: the new commit carries no AI attribution. The subject is the Intent title and may
# name a product (ChatGPT, Claude, Codex) the change is about; attribution lives in the body.
no_ai_attribution() {
  ! git log -1 --format=%B | grep -qiE "co-authored-by|generated (with|by)" &&
    ! git log -1 --format=%b | grep -qiE "claude|chatgpt|openai|codex"
}
