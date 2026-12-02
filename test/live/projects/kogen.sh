# Kogen itself (REL-2, REL-3). REPO is a disposable repository holding the candidate source with
# an ordinary Git baseline (its commits are test data), made with test/live/self-repo.sh.
REPO=${KOGEN_SELF_REPO:?set KOGEN_SELF_REPO to the disposable repository made by test/live/self-repo.sh}
SLUG=unreadable-login
# Commit-msg hooks often reject messages that name an AI product or tool, so the request asks for
# a title without one.
REQUEST='When the saved ChatGPT credential file (~/.kogen/credentials/chatgpt.json) contains invalid JSON, kogen provider list currently reports an unusable login and exits zero. It should instead exit 4 with the provider/login error, say that the saved login cannot be read, and give the actionable ChatGPT sign-in command. An absent credential should still be reported as signed out and exit zero. The Intent title becomes a commit subject in a repository whose commit-msg hook rejects names of AI products and tools, so the title must not name one.'
INTERRUPT_AFTER=120

configure() {
  python3 - <<'PYCONFIG'
import re
p = ".kogen/project.yaml"
with open(p, encoding="utf-8", newline="") as config:
    s = config.read()
commands = [v.replace("''", "'") for v in re.findall(r"run: '((?:[^']|'')*)'", s)]
# The model may respell a detected check of the same name (SET-11); the tool and its job must stay.
checks = {n: r.replace("''", "'") for n, r in re.findall(r"- name: (\S+)\r?\n\s+run: '((?:[^']|'')*)'", s)}
# Kogen is a Go program under cli/ (no Erlang or Elixir): init selects the nested Go module's checks.
for name, tool in [("go-format", "gofmt -l"), ("go-test", "go test"), ("go-vet", "go vet"), ("go-build", "go build")]:
    command = checks.get(name, "")
    assert command.startswith("(cd cli && ") and tool in command, f"init did not select {name}: (cd cli && {tool} ...)"
assert "    - '(cd cli && go mod download)'" in s, "init did not select the Go module setup"
# Select only direct children of commands.acceptance in init's block YAML.
def one_key(text, indent, key):
    matches = list(re.finditer(rf"(?m)^{' ' * indent}{key}[ \t]*:", text))
    assert len(matches) == 1, f"expected one {key} key"
    return matches[0]


def block(text, indent, key):
    header = one_key(text, indent, key)
    body = re.match(r"[ \t]*(?:#[^\r\n]*)?\r?\n", text[header.end():])
    assert body, f"expected a block for {key}"
    start = header.end() + body.end()
    tail = text[start:]
    end = re.search(rf"(?m)^ {{0,{indent}}}[^ \t#\r\n]", tail)
    return start, tail[:end.start()] if end else tail


commands_start, command_block = block(s, 0, "commands")
acceptance_start, acceptance = block(command_block, 2, "acceptance")


def scalar(key):
    start = one_key(acceptance, 4, key).end()
    value = re.match(r"[ \t]*'((?:[^'\r\n]|'')*)'[ \t]*(?:#[^\r\n]*)?(?=\r?$)",
                     acceptance[start:], re.MULTILINE)
    assert value, f"expected a single-quoted {key} value"
    offset = commands_start + acceptance_start + start
    return offset + value.start(1), offset + value.end(1), value[1].replace("''", "'")


field_start, field_end, steps_dir = scalar("steps_dir")
run_start, run_end, runner = scalar("run")
assert '$KOGEN_CUCUMBER/@cucumber/cucumber/bin/cucumber.js' in runner, "init did not select the bundled runner"
assert '"$KOGEN_NODE"' in runner, "runner must use the installed Node"
assert '--format "message:$KOGEN_ACCEPTANCE_REPORT" "$KOGEN_ACCEPTANCE_FEATURES"' in runner, "runner paths must stay quoted"

# Match shell words in the generated simple command so a quoted option value
# containing --require and the old path is not itself treated as an option.
parts = list(re.finditer(r"""[ \t]+|(?:'[^']*'|"(?:[^"\\]|\\.)*"|\\.|[^ \t'"\\;&|<>()#`])+""", runner))
assert "".join(m[0] for m in parts) == runner, "expected a simple acceptance runner command"
words = [m for m in parts if m[0][0] not in " \t"]
glob = steps_dir + "/*.js"
requires = [(arg, quote) for option, arg in zip(words, words[1:]) if option[0] == "--require"
            for quote in ("'", '"', "") if arg[0] == quote + glob + quote]
assert steps_dir and len(requires) == 1, "expected one --require argument matching acceptance.steps_dir"
arg, quote = requires[0]
destination = "test/intents/steps"
runner = runner[:arg.start()] + quote + destination + "/*.js" + quote + runner[arg.end():]
for start, end, value in sorted([(field_start, field_end, destination),
                                 (run_start, run_end, runner.replace("'", "''"))], reverse=True):
    s = s[:start] + value + s[end:]
for command in ["cd test/acceptance && npm ci --silent --no-audit --no-fund", "cd spec && npm ci --silent --no-audit --no-fund"]:
    if command.split(" --")[0] not in s:
        s = re.sub(r"(?m)^  fix:", "    - '" + command + "'\n  fix:", s, count=1)
for name, command in [("self-go-race", "cd cli && go test -race ./..."), ("self-spec", "cd spec && sh check.sh")]:
    if command not in commands:
        s = re.sub(r"(?m)^  acceptance:", "    - {name: " + name + ", run: '" + command + "'}\n  acceptance:", s, count=1)
with open(p, "w", encoding="utf-8", newline="") as config:
    config.write(s)
PYCONFIG
  mkdir -p test/intents/steps
  printf 'Cucumber step definitions for Kogen self-build Intents.\n' > test/intents/steps/README.md
}

verify_without_kogen() {
  NODE_PATH=test/acceptance/node_modules test/acceptance/node_modules/.bin/cucumber-js --strict --require 'test/intents/steps/*.js' ".kogen/intents/$SLUG/acceptance.feature" && (cd cli && go vet ./... && go test -race ./...) && (cd spec && sh check.sh)
}
