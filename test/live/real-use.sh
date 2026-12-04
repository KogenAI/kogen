#!/bin/sh
# Release acceptance on a real project (REL-1), rerunnable; stops at the first failed check and
# prints a transcript with UTC times.
#
#   sh test/live/real-use.sh <project> <archive-url>
#
# <project> names test/live/projects/<project>.sh, or is the path of such a file kept elsewhere (the
# external acceptance check on other projects). It sets REPO, SLUG, REQUEST, configure(),
# verify_without_kogen() and optionally INTERRUPT_AFTER (seconds to wait for the first Build to start, default 60).
# It may also define prepare_repo (run before REPO is cloned; nonzero stops the run as blocked) and
# JOURNEY_FILE (the file the final commit must hold, default the Intent's acceptance.feature).
# <archive-url> is the release archive for this platform (https:// or file://).
#
# The run records its stages (shape, approve, build, verify, review, commit) through journey.sh in
# $run_dir/journey.tsv and concludes with $run_dir/journey-result.txt (see docs/live-release-journey.md).
#
# Step 2 is the real browser login: it runs `kogen provider login chatgpt` and waits for the
# person at the browser. With KOGEN_LIVE_CREDENTIALS=<command> set, that command writes the
# credentials into the fresh HOME instead (for an unattended rerun by the implementer).
#
# The run proves the route the run home's login selects, read from `kogen provider list` after
# step 2: "claude-code" when the list has `claude-code: token saved (not verified)` and no line
# starting `chatgpt: signed in` or `chatgpt: managed access snapshot`, whatever its state, otherwise
# "chatgpt"; a refused managed snapshot never falls back to another route.
#   (a) Claude Code only: a seat's Claude Code token arrives through KOGEN_LIVE_CREDENTIALS, e.g.
#         KOGEN_LIVE_CREDENTIALS='kogen provider login claude-code < <token file>' \
#           sh test/live/real-use.sh <project> <archive-url>
#       init writes `executor: claude-code` for shape, build and review and installs Kogen's managed
#       Claude Code runtime; the Build's model work is its executor_round events.
#   (b) ChatGPT: the browser login, or KOGEN_LIVE_CREDENTIALS writing ~/.kogen/credentials/chatgpt.json:
#       an ordinary profile, or a managed access snapshot (mode "managed_access", provider "chatgpt",
#       access_token and expires_at, no refresh_token) as a regular file the command derives from the
#       operator's one dedicated local refresh owner outside the repository; that state, its OAuth
#       refresh value and any link to it never enter the run home. A fresh snapshot lists as
#       `chatgpt: managed access snapshot fresh (...)` and satisfies readiness; a stale, malformed,
#       foreign-provider or refresh-bearing one stops the run at the `chatgpt: signed in` check.
#       init writes `provider: chatgpt` for the three roles; the Build's model work is its tool_call
#       events.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
project=$1 url=$2
case "$project" in
  */*) settings=$(cd "$(dirname "$project")" && pwd)/$(basename "$project"); project=$(basename "$project" .sh) ;;
  *) settings=$here/projects/$project.sh ;;
esac
. "$settings"
. "$here/checked.sh"
INTERRUPT_AFTER=${INTERRUPT_AFTER:-60}

run_dir=${KOGEN_LIVE_RUN_DIR:-$(mktemp -d "${TMPDIR:-/tmp}/kogen-real-use-$project.XXXXXX")}
mkdir -p "$run_dir"
run_dir=$(cd "$run_dir" && pwd -P)
log="$run_dir/transcript.txt"
say() { printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" | tee -a "$log"; }
fail() { say "FAIL: $*"; exit 1; }
check() { if eval "$1"; then say "ok: $2"; else fail "$2"; fi; }
. "$here/journey.sh"
# A failure while a stage is open records that stage as failed before the run stops.
fail() { say "FAIL: $*"; if [ -n "${journey_open:-}" ]; then journey_stage "$journey_open" failed; fi; exit 1; }
journey_open=

# A fresh user HOME that keeps the host's own Git configuration (identity, hooks, signing).
real_home=$HOME
export HOME="$run_dir/home" KOGEN_NO_BROWSER=${KOGEN_NO_BROWSER:-0}
mkdir -p "$HOME"
[ -f "$real_home/.gitconfig" ] && printf '[include]\n\tpath = %s/.gitconfig\n' "$real_home" > "$HOME/.gitconfig"
[ -d "$real_home/.gnupg" ] && export GNUPGHOME="${GNUPGHOME:-$real_home/.gnupg}"
say "run folder $run_dir, project $project, archive $url, $(uname -s)-$(uname -m)"
journey_begin
# A project whose source needs authenticated access prepares it first; a blocked source stops the run.
if type prepare_repo >/dev/null 2>&1; then run_logged prepare_repo; fi

# 1. Download, install, version from /.
curl -fsSL -o "$run_dir/kogen.tar.gz" "$url"
mkdir "$run_dir/archive" && tar -xzf "$run_dir/kogen.tar.gz" -C "$run_dir/archive"
run_logged sh "$run_dir"/archive/kogen-*/install.sh
export PATH="$HOME/.local/bin:$PATH"
check '(cd / && kogen version) >> "$log"' "kogen version works from /"

# 2. Login before init, which asks the model to configure an existing repository.
if [ -n "${KOGEN_LIVE_CREDENTIALS:-}" ]; then
  sh -c "$KOGEN_LIVE_CREDENTIALS" >> "$log"
  say "login: credentials written by KOGEN_LIVE_CREDENTIALS (unattended rerun; the browser login is the person's step)"
else
  run_logged kogen provider login chatgpt
fi
list=$(kogen provider list) || fail "kogen provider list failed"
printf '%s\n' "$list" > "$run_dir/provider-list.out"
route=$(live_route "$list")
say "route: $route"
if [ "$route" = claude-code ]; then
  check 'printf "%s\n" "$list" | grep -q "^claude-code: token saved (not verified)$"' "kogen provider list shows claude-code: token saved (not verified)"
elif chatgpt_managed "$list"; then
  check 'chatgpt_managed "$list"' "kogen provider list shows chatgpt: managed access snapshot fresh"
  check 'managed_snapshot_isolated' "the managed ChatGPT snapshot is the run home's own access-only file"
else
  check 'printf "%s\n" "$list" | grep -q "^chatgpt: signed in"' "kogen provider list shows chatgpt: signed in"
fi

# 3. Fresh clone, init, assert the selected commands, commit project-specific adjustments.
git clone -q "$REPO" "$run_dir/project"
cd "$run_dir/project"
start=$(git rev-parse HEAD)
run_live_init "$project"
check 'python3 - "$route" .kogen/models.yaml <<'"'"'EOF'"'"'
import sys
route, roles, top, current = sys.argv[1], {}, False, None
for line in open(sys.argv[2]).read().split("\n"):
    if line.rstrip() == "models:":
        top, current = True, None
    elif top and line.startswith("  ") and not line.startswith("   ") and line.rstrip().endswith(":"):
        current = roles[line.strip()[:-1]] = {}
    elif current is not None and line.startswith("    ") and ":" in line:
        key, value = line.strip().split(":", 1)
        current[key] = value.strip()
    elif line.strip():
        top, current = top and line.startswith(" "), None
for name in ("shape", "build", "review"):
    role = roles.get(name)
    if role is None:
        sys.exit(1)
    if route == "claude-code":
        ok = role.get("executor") == "claude-code" and "provider" not in role
    else:
        ok = role.get("provider") == "chatgpt" and role.get("executor", "native") == "native"
    if not ok:
        sys.exit(1)
EOF' ".kogen/models.yaml from kogen init runs shape, build and review on $route"
if [ "$route" = claude-code ]; then
  runtime_installed() {
    line=$(kogen provider list | sed -n 's/^claude-code runtime: Claude Code \([^ ]*\) installed (\(.*\))$/\1 \2/p' | head -1)
    [ -n "$line" ] || return 1
    version=${line%% *} binary=${line#* }
    [ "$binary" = "$HOME/.kogen/claude-code/$version/claude" ] && [ -f "$binary" ] && [ -x "$binary" ]
  }
  check 'runtime_installed' "the managed Claude Code runtime is installed in the run home"
fi
cat .kogen/project.yaml >> "$log"
configure
git add -A
if ! git diff --cached --quiet; then git commit -q -m "Configure Kogen"; fi
configured=$(git rev-parse HEAD)
say "configured: $(git log -1 --format='%h %s')"

# 4. Shape; answer any question with its recommended option.
printf '%s\n' "$REQUEST" > "$run_dir/request.md"
journey_open=shape
set +e
kogen intent shape "$SLUG" "$run_dir/request.md" > "$run_dir/shape.out" 2>> "$log"; code=$?
while [ $code -eq 5 ] && grep -q '^Questions for' "$run_dir/shape.out"; do
  cat "$run_dir/shape.out" >> "$log"
  awk '/^[0-9]+\. /{n=$1; sub(/\.$/,"",n)} /\(recommended\)/{l=$1; sub(/\)$/,"",l); print n": "l}' "$run_dir/shape.out" > "$run_dir/answers.txt"
  say "answering: $(tr '\n' ' ' < "$run_dir/answers.txt")"
  kogen intent shape "$SLUG" "$run_dir/answers.txt" > "$run_dir/shape.out" 2>> "$log"; code=$?
done
set -e
cat "$run_dir/shape.out" >> "$log"
[ $code -eq 0 ] || fail "shaping ended with exit $code"
check 'grep -q "fail now" "$run_dir/shape.out"' "the Intent is ready with its scenarios failing"
journey_stage shape ok; journey_open=

# 5. Read the Intent and step files, approve with the card's hash.
journey_open=approve
kogen intent approve "$SLUG" > "$run_dir/card.out" || [ $? -eq 5 ]
say "read the approval card in card.out"
# Keep the exact reviewed files separate from command output. They can
# legitimately describe a login command that this journey must not suggest.
for f in $(sed -n '/^Files$/,/^Approve with:$/s/^  - //p' "$run_dir/card.out"); do
  printf '\n----- %s\n' "$f" >> "$run_dir/reviewed-approval.txt"
  cat "$f" >> "$run_dir/reviewed-approval.txt"
done
say "read the Intent and step files in reviewed-approval.txt"
hash=$(sed -n "s/^  kogen intent approve $SLUG //p" "$run_dir/card.out")
run_logged kogen intent approve "$SLUG" "$hash"
journey_stage approve ok; journey_open=

# 6. Build, interrupt it, discard the edits.
journey_open=build
previous_runs="$run_dir/previous-build-runs.txt"
for output in .kogen/local/runs/*/log.jsonl; do
  [ ! -f "$output" ] || printf '%s\n' "$output"
done > "$previous_runs"
kogen intent build "$SLUG" > "$run_dir/build1.out" 2>> "$log" &
pid=$!
if ! wait_for_build_start "$pid" .kogen/local/runs "$SLUG" "$previous_runs" "$INTERRUPT_AFTER"; then
  kill -TERM "$pid" 2>/dev/null || :
  cat "$run_dir/build1.out" >> "$log"
  fail "the first Build did not record a native start event"
fi
t0=$(date +%s)
kill -INT "$pid" || fail "the first Build exited before SIGINT"
set +e; wait $pid; code=$?; set -e
took=$(( $(date +%s) - t0 ))
cat "$run_dir/build1.out" >> "$log"
check '[ $code -eq 130 ] && [ $took -le 15 ]' "the interrupted Build exited 130 within 15 s (exit $code, ${took} s)"
check '[ "$(git rev-parse HEAD)" = "$configured" ]' "no new commit after the interrupt"
for f in $(sed -n 's/^  edited: //p' "$run_dir/build1.out" | tr ',' ' '); do
  if git cat-file -e "HEAD:$f" 2>/dev/null; then git checkout -q -- "$f"; else rm -rf "$f"; fi
done
say "discarded the listed edits"

# 7. Build again: model work runs, the Build lands with review approved.
set +e; kogen intent build "$SLUG" > "$run_dir/build2.out" 2>> "$log"; code=$?; set -e
cat "$run_dir/build2.out" >> "$log"
[ $code -eq 0 ] || fail "the second Build ended with exit $code"
run=$(ls -t .kogen/local/runs | head -1)
if [ "$route" = claude-code ]; then
  check 'grep "\"event\":\"executor_round\"" .kogen/local/runs/$run/log.jsonl | grep -q "\"executor\":\"claude-code\""' "at least one Claude Code round ran in the Build"
else
  check 'grep -q "\"event\":\"tool_call\"" .kogen/local/runs/$run/log.jsonl' "at least one tool call ran with the default configuration"
fi
journey_stage build ok; journey_open=review
check 'grep -q "^  review: approved" "$run_dir/build2.out"' "the Build landed with review: approved"
journey_stage review ok; journey_open=
if grep -q '"green":false' ".kogen/local/runs/$run/log.jsonl" || grep -q '"verdict":"changes"' ".kogen/local/runs/$run/log.jsonl"; then
  say "repair: yes (a failing pass or a changes review was repaired)"
else
  say "repair: no (the first pass was green and the first review approved)"
fi

# 8. Without Kogen: the project's own acceptance command and tests on the new commit.
new=$(git rev-parse HEAD)
say "new commit $new"
journey_open=verify
verify_project
say "ok: the project's own acceptance command and tests pass without Kogen"
journey_stage verify ok; journey_open=commit
title=$(sed -n '1s/^# //p' ".kogen/intents/$SLUG/intent.md")
check '[ "$(git log -1 --format=%s)" = "$title" ]' "commit subject is the Intent title"
check '[ "$(git log -1 --format=%b | grep -c .)" = 1 ] && git log -1 --format=%b | grep -qx "Kogen-Intent: $SLUG"' "the only trailer is Kogen-Intent: $SLUG"
check 'no_ai_attribution' "no AI attribution"
if [ "$(git config --get commit.gpgsign || true)" = "true" ]; then
  check 'git cat-file commit HEAD | grep -q "^gpgsig"' "signed, as this host's Git configuration says"
else
  check '! git cat-file commit HEAD | grep -q "^gpgsig"' "unsigned, as this host's Git configuration says"
fi
journey_stage commit ok; journey_open=
git show --stat --format='%H %s' HEAD >> "$log"
cat .kogen/local/runs/$run/review-*.json > "$run_dir/reviewed-result.txt"
say "read the saved review(s) in reviewed-result.txt"

# 9. No Kogen process alive, no token anywhere.
check '! pgrep -f "$HOME/.local/lib/kogen" >/dev/null' "no Kogen process is alive"
python3 - "$HOME/.kogen/credentials/$route.json" "$run_dir/project" "$run_dir" "$route" > "$run_dir/leak.txt" <<'EOF'
import json, os, sys
c = json.load(open(sys.argv[1]))
keys = ("api_key",) if sys.argv[4] == "claude-code" else ("access_token", "refresh_token")
secrets = [c[k].encode() for k in keys if c.get(k)]
paths = [os.path.join(sys.argv[3], f) for f in os.listdir(sys.argv[3]) if os.path.isfile(os.path.join(sys.argv[3], f))]
for p in paths:
    if any(s in open(p, "rb").read() for s in secrets):
        print(p)
for base, _, files in os.walk(sys.argv[2]):
    if "/.git" in base:
        continue
    for f in files:
        p = os.path.join(base, f)
        try:
            data = open(p, "rb").read()
        except OSError:
            continue
        if any(s in data for s in secrets):
            print(p)
EOF
check '[ ! -s "$run_dir/leak.txt" ]' "no credential token in the project, .kogen/local, the transcript or the command outputs"
if [ "$route" = claude-code ]; then
  check 'claude_route_outputs_clean' "no ChatGPT login hint in the transcript or the command outputs"
fi

# 10. Uninstall.
run_logged kogen uninstall
hash -r
check '[ "$(command -v kogen || true)" != "$HOME/.local/bin/kogen" ] && [ ! -e "$HOME/.local/bin/kogen" ] && [ ! -e "$HOME/.local/lib/kogen" ]' "kogen is gone"
check '[ -f "$HOME/.kogen/credentials/$route.json" ] && [ -f .kogen/project.yaml ] && [ "$(git rev-parse HEAD)" = "$new" ]' "the project and ~/.kogen are intact"
journey_conclude "$start" "${JOURNEY_FILE:-.kogen/intents/$SLUG/acceptance.feature}"
say "REL-1 passed for $project"
